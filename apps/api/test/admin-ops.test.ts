import { describe, expect, test } from "bun:test";

import { route } from "../src/http/router";
import { caller, NOW, user, world } from "./helpers";

type W = Awaited<ReturnType<typeof world>>;
const as = (w: W, who: keyof W["people"]) => {
  const c = caller(w.people[who]);
  return (method: string, path: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) =>
    route(w.deps, c, method, path, body, query);
};
const body = (r: { body: unknown }) => r.body as Record<string, unknown>;

describe("admin changes a manager's places", () => {
  test("a shelter manager's shelters change, and the very next request uses them", async () => {
    const w = await world();
    const admin = as(w, "admin");
    const before = (await w.deps.users.get("shelter"))!.version!;
    const r = await admin("PATCH", "/v1/users/shelter", {
      shelterIds: ["pinecrest", "cedarvale"],
      expectedVersion: before,
    });
    expect(r.status).toBe(200);
    const after = await w.deps.users.get("shelter");
    expect(after!.shelterIds.toSorted()).toEqual(["cedarvale", "pinecrest"]);
    expect(after!.version).toBe(before + 1);
    // The audit entry records what changed, from what.
    const entry = [...w.fake.items.values()].find((i) => i.action === "user.update")!;
    expect(entry.detail).toMatchObject({ shelterIds: ["pinecrest", "cedarvale"], fromShelterIds: ["pinecrest"] });
    // The manager can now update the added shelter.
    const mgr = caller((await w.deps.users.get("shelter"))!);
    const shelter = await w.deps.shelters.get("cedarvale");
    const counts = await route(w.deps, mgr, "PUT", "/v1/shelters/cedarvale/counts", {
      occupancy: 12,
      stock: { BLANKET: 1, JACKET: 0 },
      expectedVersion: shelter!.version,
    });
    expect(counts.status).toBe(200);
  });

  test("a stale screen is refused (409), not overwritten", async () => {
    const w = await world();
    const admin = as(w, "admin");
    expect((await admin("PATCH", "/v1/users/shelter", { shelterIds: ["cedarvale"], expectedVersion: 0 })).status).toBe(
      200,
    );
    const stale = await admin("PATCH", "/v1/users/shelter", { shelterIds: ["pinecrest"], expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect((await w.deps.users.get("shelter"))!.shelterIds).toEqual(["cedarvale"]);
  });

  test("role rules: managers keep at least one place, and only of their kind; others get none", async () => {
    const w = await world();
    await w.deps.users.create(user("vol-x", "VOLUNTEER"));
    const admin = as(w, "admin");
    const cases: [string, Record<string, unknown>, string][] = [
      ["shelter", { shelterIds: [] }, "Assign at least one shelter."],
      ["shelter", { centreIds: ["harbor"] }, "Shelter managers aren't assigned centres."],
      ["centre", { centreIds: [] }, "Assign at least one centre."],
      ["centre", { shelterIds: ["pinecrest"] }, "Centre managers aren't assigned shelters."],
      ["vol-x", { shelterIds: ["pinecrest"] }, "Only shelter and centre managers are assigned places."],
      ["shelter", { shelterIds: ["nowhere"] }, "Unknown shelter nowhere."],
      ["centre", { centreIds: ["nowhere"] }, "Unknown centre nowhere."],
      ["shelter", { shelterIds: ["pinecrest"], expectedVersion: -1 }, "expectedVersion must be a whole number."],
    ];
    for (const [sub, change, message] of cases) {
      const r = await admin("PATCH", `/v1/users/${sub}`, change);
      expect([sub, r.status, body(r).error]).toEqual([sub, 400, message]);
    }
    expect([...w.fake.items.values()].filter((i) => i.action === "user.update")).toHaveLength(0);
  });

  test("nobody but an admin can change places, including the manager themself", async () => {
    const w = await world();
    for (const who of ["shelter", "centre", "volunteer", "viewer"] as const) {
      const r = await as(w, who)("PATCH", "/v1/users/shelter", { shelterIds: ["pinecrest", "cedarvale"] });
      expect([who, r.status]).toEqual([who, 403]);
    }
    expect((await w.deps.users.get("shelter"))!.shelterIds).toEqual(["pinecrest"]);
  });
});

describe("vans out of service", () => {
  async function withVan(w: W, homeCentreId: string | null) {
    const r = await as(w, "admin")("POST", "/v1/vehicles", {
      vehicleId: "van-1",
      label: "Van 1",
      capacitySlots: 4,
      ...(homeCentreId ? { homeCentreId } : {}),
    });
    expect(r.status).toBe(201);
  }
  const version = async (w: W) =>
    (body(await as(w, "admin")("GET", "/v1/vehicles")).vehicles as { vehicleId: string; version: number }[]).find(
      (v) => v.vehicleId === "van-1",
    )!.version;

  test("admin takes a van out of service and back, with a version check and audit entries", async () => {
    const w = await world();
    await withVan(w, null);
    const admin = as(w, "admin");
    const v0 = await version(w);
    const out = await admin("PATCH", "/v1/vehicles/van-1", { status: "OUT_OF_SERVICE", expectedVersion: v0 });
    expect(out.status).toBe(200);
    expect((body(out).vehicle as { status: string }).status).toBe("OUT_OF_SERVICE");
    expect((await admin("PATCH", "/v1/vehicles/van-1", { status: "AVAILABLE", expectedVersion: v0 })).status).toBe(409);
    const back = await admin("PATCH", "/v1/vehicles/van-1", { status: "AVAILABLE", expectedVersion: await version(w) });
    expect(back.status).toBe(200);
    const audit = [...w.fake.items.values()]
      .filter((i) => i.action === "vehicle.status")
      .map((i) => (i.detail as { status: string }).status);
    expect(audit.toSorted()).toEqual(["AVAILABLE", "OUT_OF_SERVICE"]);
  });

  test("only an admin or the home centre's manager may change a van", async () => {
    const w = await world();
    await withVan(w, "harbor");
    const v0 = await version(w);
    for (const who of ["shelter", "volunteer", "viewer"] as const) {
      const r = await as(w, who)("PATCH", "/v1/vehicles/van-1", { status: "OUT_OF_SERVICE", expectedVersion: v0 });
      expect([who, r.status]).toEqual([who, 403]);
    }
    await w.deps.users.create(user("centre-2", "COLLECTION_CENTRE_MANAGER", { centreIds: ["ridge"] }));
    const other = await route(w.deps, caller((await w.deps.users.get("centre-2"))!), "PATCH", "/v1/vehicles/van-1", {
      status: "OUT_OF_SERVICE",
      expectedVersion: v0,
    });
    expect(other.status).toBe(403);
    expect(
      (await as(w, "centre")("PATCH", "/v1/vehicles/van-1", { status: "OUT_OF_SERVICE", expectedVersion: v0 })).status,
    ).toBe(200);
  });

  test("bad input is refused", async () => {
    const w = await world();
    await withVan(w, null);
    const admin = as(w, "admin");
    expect((await admin("PATCH", "/v1/vehicles/van-1", { status: "BROKEN", expectedVersion: 0 })).status).toBe(400);
    expect((await admin("PATCH", "/v1/vehicles/van-1", { status: "OUT_OF_SERVICE" })).status).toBe(400);
    expect((await admin("PATCH", "/v1/vehicles/nope", { status: "OUT_OF_SERVICE", expectedVersion: 0 })).status).toBe(
      404,
    );
  });
});

describe("audit log by day", () => {
  const today = new Date(NOW).toISOString().slice(0, 10);

  test("returns only the entry fields, newest first, with no keys, TTL or emails", async () => {
    const w = await world();
    const admin = as(w, "admin");
    await admin("PATCH", "/v1/users/shelter", { shelterIds: ["cedarvale"] });
    const r = await admin("GET", `/v1/audit/${today}`);
    expect(r.status).toBe(200);
    const events = body(r).events as Record<string, unknown>[];
    expect(events.length).toBeGreaterThan(0);
    for (const e of events)
      expect(Object.keys(e).toSorted()).toEqual(["action", "actor", "at", "detail", "ref", "target"]);
    expect(JSON.stringify(r.body)).not.toContain("@");
    expect(JSON.stringify(r.body)).not.toContain("ttl");
  });

  test("dates are validated: real day, not in the future, within the 400-day retention", async () => {
    const w = await world();
    const admin = as(w, "admin");
    expect((await admin("GET", "/v1/audit/2026-02-30")).status).toBe(400);
    expect((await admin("GET", "/v1/audit/2026-12-20")).status).toBe(400); // NOW is 2026-12-19
    expect((await admin("GET", "/v1/audit/2025-01-01")).status).toBe(400);
    expect((await admin("GET", "/v1/audit/2026-06-01")).status).toBe(200);
  });

  test("only admins read it", async () => {
    const w = await world();
    for (const who of ["centre", "shelter", "volunteer", "viewer"] as const) {
      expect([who, (await as(w, who)("GET", `/v1/audit/${today}`)).status]).toEqual([who, 403]);
    }
  });
});
