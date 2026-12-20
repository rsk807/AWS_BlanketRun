import { applySuggestion, calculateShelterDemand } from "@blanketrun/domain";
import { describe, expect, test } from "bun:test";

import { route } from "../src/http/router";
import { claim } from "../src/reservations/dynamo-reservations";
import { caller, NOW, user, world } from "./helpers";

type Body = Record<string, unknown>;

async function as(w: Awaited<ReturnType<typeof world>>, who: keyof Awaited<ReturnType<typeof world>>["people"]) {
  const c = caller(w.people[who]);
  return (method: string, path: string, body: Body = {}, query: Record<string, string> = {}) =>
    route(w.deps, c, method, path, body, query);
}

async function withVolunteers() {
  const w = await world();
  await w.deps.users.create(user("v-asha", "VOLUNTEER", { name: "Asha Kumari Rao", email: "asha@example.org" }));
  await w.deps.users.create(user("v-ben", "VOLUNTEER", { name: "Ben", status: "INVITED" }));
  await w.deps.users.create(user("v-cy", "VOLUNTEER", { name: "Cy Old", status: "SUSPENDED" }));
  await w.deps.users.create(user("v-dee", "VOLUNTEER", { name: "Dee Pending", status: "PENDING" }));
  return w;
}

describe("GET /v1/volunteers", () => {
  test("managers and viewers see approved volunteers by display name, never email", async () => {
    const w = await withVolunteers();
    for (const who of ["centre", "shelter", "viewer"] as const) {
      const res = await (await as(w, who))("GET", "/v1/volunteers");
      expect(res.status).toBe(200);
      const list = (res.body as { volunteers: Body[] }).volunteers;
      expect(list.map((v) => String(v.volunteerId)).toSorted((x, y) => x.localeCompare(y))).toEqual([
        "v-asha",
        "v-ben",
        "volunteer",
      ]);
      expect(list.find((v) => v.volunteerId === "v-asha")?.displayName).toBe("Asha R.");
      expect(JSON.stringify(res.body)).not.toContain("@");
      expect(JSON.stringify(res.body)).not.toContain("Kumari");
    }
  });

  test("admins also see suspended volunteers; pending requests are never listed", async () => {
    const w = await withVolunteers();
    const res = await (await as(w, "admin"))("GET", "/v1/volunteers");
    const ids = (res.body as { volunteers: Body[] }).volunteers.map((v) => v.volunteerId);
    expect(ids).toContain("v-cy");
    expect(ids).not.toContain("v-dee");
  });

  test("a volunteer sees only themself, with their active runs", async () => {
    const w = await withVolunteers();
    w.fake.put({
      pk: "CENTRE#harbor",
      sk: "ITEM#THERMAL_BLANKET",
      available: 10,
      held: 0,
      collected: 0,
      delivered: 0,
      version: 0,
    });
    await claim(
      w.doc,
      "blanketrun",
      {
        requestId: "r1",
        centreId: "harbor",
        item: "THERMAL_BLANKET",
        quantity: 3,
        shelterId: "pinecrest",
        volunteerId: "volunteer",
      },
      NOW,
    );
    const res = await (await as(w, "volunteer"))("GET", "/v1/volunteers");
    expect(res.body).toEqual({
      volunteers: [
        {
          volunteerId: "volunteer",
          displayName: "volunteer",
          status: "ACTIVE",
          activeAssignments: [
            {
              requestId: "r1",
              status: "HELD",
              centreId: "harbor",
              shelterId: "pinecrest",
              item: "THERMAL_BLANKET",
              quantity: 3,
              vehicleId: null,
            },
          ],
        },
      ],
      nextCursor: null,
    });
  });

  test("pages with an opaque cursor and rejects a forged one", async () => {
    const w = await withVolunteers();
    const get = await as(w, "admin");
    const first = (await get("GET", "/v1/volunteers", {}, { limit: "2" })).body as {
      volunteers: Body[];
      nextCursor: string;
    };
    expect(first.volunteers).toHaveLength(2);
    // The cursor must not carry the index key, which holds the volunteer's email.
    expect(Buffer.from(first.nextCursor, "base64url").toString("utf8")).not.toContain("@");
    const second = (await get("GET", "/v1/volunteers", {}, { limit: "2", cursor: first.nextCursor })).body as {
      volunteers: Body[];
    };
    const all = [...first.volunteers, ...second.volunteers].map((v) => v.volunteerId);
    expect(new Set(all).size).toBe(all.length);

    const forged = Buffer.from(JSON.stringify({ gsi1pk: "SHELTERS", gsi1sk: "x" })).toString("base64url");
    expect((await get("GET", "/v1/volunteers", {}, { cursor: forged })).status).toBe(400);
    const notAVolunteer = Buffer.from(JSON.stringify({ after: "admin" })).toString("base64url");
    expect((await get("GET", "/v1/volunteers", {}, { cursor: notAVolunteer })).status).toBe(400);
    expect((await get("GET", "/v1/volunteers", {}, { limit: "1000" })).status).toBe(400);
  });
});

describe("vans", () => {
  test("only admins register vans; everyone signed in can list them; no positions", async () => {
    const w = await world();
    for (const who of ["centre", "shelter", "volunteer", "viewer"] as const) {
      const res = await (
        await as(w, who)
      )("POST", "/v1/vehicles", {
        vehicleId: "BR-01",
        label: "Van 1",
        capacitySlots: 40,
      });
      expect(res.status).toBe(403);
    }
    const admin = await as(w, "admin");
    expect(
      (
        await admin("POST", "/v1/vehicles", {
          vehicleId: "BR-01",
          label: "Van 1",
          capacitySlots: 40,
          homeCentreId: "harbor",
        })
      ).status,
    ).toBe(201);
    expect((await admin("POST", "/v1/vehicles", { vehicleId: "BR-01", label: "Again", capacitySlots: 4 })).status).toBe(
      409,
    );
    const list = await (await as(w, "volunteer"))("GET", "/v1/vehicles");
    expect(list.body).toMatchObject({
      tracking: "none",
      vehicles: [{ vehicleId: "BR-01", status: "AVAILABLE", capacitySlots: 40, freeSlots: 40, position: null }],
    });
  });

  test("status changes: admin or the home centre's manager, with optimistic versioning", async () => {
    const w = await world();
    const admin = await as(w, "admin");
    await admin("POST", "/v1/vehicles", {
      vehicleId: "BR-01",
      label: "Van",
      capacitySlots: 10,
      homeCentreId: "harbor",
    });
    await admin("POST", "/v1/vehicles", { vehicleId: "BR-02", label: "Van", capacitySlots: 10, homeCentreId: "ridge" });
    const centre = await as(w, "centre"); // manages harbor only
    expect((await centre("PATCH", "/v1/vehicles/BR-01", { status: "OUT_OF_SERVICE", expectedVersion: 0 })).status).toBe(
      200,
    );
    // Cross-centre: refused.
    expect((await centre("PATCH", "/v1/vehicles/BR-02", { status: "OUT_OF_SERVICE", expectedVersion: 0 })).status).toBe(
      403,
    );
    // Stale version: conflict, not a silent overwrite.
    expect((await admin("PATCH", "/v1/vehicles/BR-01", { status: "AVAILABLE", expectedVersion: 0 })).status).toBe(409);
    const shelter = await as(w, "shelter");
    expect((await shelter("PATCH", "/v1/vehicles/BR-01", { status: "AVAILABLE", expectedVersion: 1 })).status).toBe(
      403,
    );
  });
});

describe("shelter profile and demand", () => {
  test("capacity and district are null until recorded, never invented", async () => {
    const w = await world();
    const res = await (await as(w, "viewer"))("GET", "/v1/shelters");
    const s = (res.body as { shelters: Body[] }).shelters[0]!;
    expect(s).toMatchObject({ capacity: null, district: null, active: true, demand: null });
  });

  test("the shelter's own manager can set capacity and close it; others cannot", async () => {
    const w = await world();
    const mine = await as(w, "shelter"); // manages pinecrest
    const set = await mine("PUT", "/v1/shelters/pinecrest/profile", { capacity: 60, expectedVersion: 0 });
    expect(set.status).toBe(200);
    expect((set.body as { shelter: Body }).shelter).toMatchObject({ capacity: 60, version: 1 });
    expect((await mine("PUT", "/v1/shelters/cedarvale/profile", { capacity: 60, expectedVersion: 0 })).status).toBe(
      403,
    );
    for (const who of ["centre", "volunteer", "viewer"] as const) {
      expect(
        (await (await as(w, who))("PUT", "/v1/shelters/pinecrest/profile", { active: false, expectedVersion: 1 }))
          .status,
      ).toBe(403);
    }
    expect((await mine("PUT", "/v1/shelters/pinecrest/profile", { active: false, expectedVersion: 0 })).status).toBe(
      409,
    );
    expect((await mine("PUT", "/v1/shelters/pinecrest/profile", { capacity: 0, expectedVersion: 1 })).status).toBe(400);
    expect((await mine("PUT", "/v1/shelters/pinecrest/profile", { active: false, expectedVersion: 1 })).status).toBe(
      200,
    );
  });
});

describe("GET /v1/reservations", () => {
  async function withRuns() {
    const w = await withVolunteers();
    for (const centre of ["harbor", "ridge"]) {
      w.fake.put({
        pk: `CENTRE#${centre}`,
        sk: "ITEM#THERMAL_BLANKET",
        available: 20,
        held: 0,
        collected: 0,
        delivered: 0,
        version: 0,
      });
    }
    const runs = [
      { requestId: "r-own", centreId: "harbor", shelterId: "pinecrest", volunteerId: "volunteer" },
      { requestId: "r-asha", centreId: "harbor", shelterId: "cedarvale", volunteerId: "v-asha" },
      { requestId: "r-ridge", centreId: "ridge", shelterId: "cedarvale", volunteerId: "v-asha" },
    ];
    for (const r of runs) {
      const res = await claim(w.doc, "blanketrun", { ...r, item: "THERMAL_BLANKET", quantity: 2 }, NOW);
      expect(res.status).toBe(201);
    }
    return w;
  }
  const ids = (res: { body: unknown }) =>
    (res.body as { reservations: Body[] }).reservations
      .map((r) => String(r.requestId))
      .toSorted((x, y) => x.localeCompare(y));

  test("each role sees only the active reservations in its scope", async () => {
    const w = await withRuns();
    expect(ids(await (await as(w, "admin"))("GET", "/v1/reservations"))).toEqual(["r-asha", "r-own", "r-ridge"]);
    expect(ids(await (await as(w, "viewer"))("GET", "/v1/reservations"))).toEqual(["r-asha", "r-own", "r-ridge"]);
    // Centre manager of harbor: not the ridge pickup.
    expect(ids(await (await as(w, "centre"))("GET", "/v1/reservations"))).toEqual(["r-asha", "r-own"]);
    // Shelter manager of pinecrest: only what is coming to pinecrest.
    expect(ids(await (await as(w, "shelter"))("GET", "/v1/reservations"))).toEqual(["r-own"]);
    // A volunteer: only their own.
    expect(ids(await (await as(w, "volunteer"))("GET", "/v1/reservations"))).toEqual(["r-own"]);
  });

  test("volunteers appear by display name only, and finished reservations drop out", async () => {
    const w = await withRuns();
    const admin = await as(w, "admin");
    const res = await admin("GET", "/v1/reservations");
    expect(JSON.stringify(res.body)).not.toContain("Kumari");
    expect(JSON.stringify(res.body)).not.toContain("@");
    expect(
      (res.body as { reservations: Body[] }).reservations.find((r) => r.requestId === "r-asha")?.volunteerName,
    ).toBe("Asha R.");
    expect((await admin("POST", "/v1/reservations/r-asha/cancel")).status).toBe(200);
    expect(ids(await admin("GET", "/v1/reservations"))).toEqual(["r-own", "r-ridge"]);
  });
});

describe("unauthenticated requests", () => {
  test("every new route needs a signed-in, active user", async () => {
    // The handler reads its configuration at load time; these are placeholders, nothing calls AWS.
    Object.assign(process.env, {
      TABLE_NAME: "blanketrun",
      COGNITO_USER_POOL_ID: "ap-south-1_test",
      COGNITO_CLIENT_ID: "test",
      COGNITO_CLIENT_SECRET: "test",
      ALLOWED_ORIGINS: "https://example.test",
    });
    const { handler } = await import("../src/handlers/http-api");
    for (const path of ["/v1/volunteers", "/v1/vehicles", "/v1/shelters", "/v1/config/realtime"]) {
      const res = await handler({
        rawPath: path,
        requestContext: { http: { method: "GET" }, authorizer: undefined },
      } as never);
      expect(res).toMatchObject({ statusCode: 401 });
    }
  });
});

describe("demand decisions", () => {
  test("an accept is audited with the quantity actually approved, and a stale revision is refused", async () => {
    const w = await world();
    const calc = calculateShelterDemand({ occupancy: 45, existing: { BLANKET: 7, JACKET: 0 } }, 10.4);
    const { record } = applySuggestion(null, calc, {
      shelterId: "pinecrest",
      periodKey: "2026-12-19",
      urgency: "HIGH",
      now: "t0",
      forecast: {
        source: "sample",
        periodStartLocal: "",
        periodEndLocal: "",
        minTemperatureC: 10.4,
        minAtLocal: null,
        timezone: "Asia/Kolkata",
        retrievedAt: "t0",
        freshness: "FRESH",
      },
    });
    await w.deps.needs.create(record);
    const suggested = record.items.BLANKET.suggested;
    expect(suggested).toBe(83); // 45 people x 2 at 8-15 C, minus 7 on hand

    const decide = await as(w, "shelter");
    const path = "/v1/shelters/pinecrest/needs/2026-12-19/decision";
    const res = await decide("POST", path, { item: "BLANKET", kind: "accept", expectedRevision: record.revision });
    expect(res.status).toBe(200);
    const audit = [...w.fake.items.values()].find((i) => i.action === "need.accept")!;
    expect(audit.detail).toEqual({ item: "BLANKET", approved: suggested, previous: null, suggested });

    const stale = await decide("POST", path, { item: "BLANKET", kind: "reject", expectedRevision: record.revision });
    expect(stale.status).toBe(409);
  });
});
