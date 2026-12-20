import { describe, expect, test } from "bun:test";

import { claimsFrom, resolveCaller } from "../src/http/auth";
import { can } from "../src/http/permissions";
import { route } from "../src/http/router";
import { buildClaimTransaction, getReservation } from "../src/reservations/dynamo-reservations";
import { caller, NOW, user, world } from "./helpers";

import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

/** True if the promise rejects (a failed write surfaces as a 500 in the handler). */
const threw = (p: Promise<unknown>) =>
  p.then(
    () => false,
    () => true,
  );
const byText = (x: unknown, y: unknown) => String(x).localeCompare(String(y));

const eventWith = (claims: Record<string, unknown>) =>
  ({ requestContext: { authorizer: { jwt: { claims } } } }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

describe("who the caller is", () => {
  test("reads sub and the flattened groups claim from an access token", () => {
    expect(
      claimsFrom(
        eventWith({ sub: "u1", token_use: "access", client_id: "bff", "cognito:groups": "[volunteer admin]" }),
        "bff",
      ),
    ).toEqual({
      sub: "u1",
      groups: ["volunteer", "admin"],
    });
  });

  test("a token from another app client in the pool is refused (it skipped the sign-in service's admin TOTP)", () => {
    expect(
      claimsFrom(eventWith({ sub: "u1", token_use: "access", client_id: "web", "cognito:groups": "admin" }), "bff"),
    ).toBeNull();
    expect(claimsFrom(eventWith({ sub: "u1", token_use: "access", "cognito:groups": "admin" }), "bff")).toBeNull();
    expect(claimsFrom(eventWith({ sub: "u1", token_use: "access", client_id: "bff" }), "")).toBeNull();
  });

  test("an ID token is not accepted as an API credential", () => {
    expect(claimsFrom(eventWith({ sub: "u1", token_use: "id", client_id: "bff" }), "bff")).toBeNull();
  });

  test("role and scope come from the stored record, never the token", async () => {
    const { deps } = await world();
    const res = await resolveCaller(deps.users, { sub: "shelter", groups: ["shelter_manager"] });
    expect(res.ok && res.caller.role).toBe("SHELTER_MANAGER");
    expect(res.ok && [...res.caller.shelterIds]).toEqual(["pinecrest"]);
  });

  test("a token claiming admin for a volunteer record is refused", async () => {
    const { deps } = await world();
    const res = await resolveCaller(deps.users, { sub: "volunteer", groups: ["admin"] });
    expect(res).toMatchObject({ ok: false, status: 403 });
  });

  test("pending, suspended and unknown users are refused", async () => {
    const { deps } = await world();
    await deps.users.create(user("p", "VOLUNTEER", { status: "PENDING" }));
    await deps.users.setStatus("volunteer", "SUSPENDED");
    expect(await resolveCaller(deps.users, { sub: "p", groups: ["volunteer"] })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await resolveCaller(deps.users, { sub: "volunteer", groups: ["volunteer"] })).toMatchObject({ ok: false });
    expect(await resolveCaller(deps.users, { sub: "nobody", groups: [] })).toMatchObject({ ok: false, status: 403 });
    expect(await resolveCaller(deps.users, null)).toMatchObject({ ok: false, status: 401 });
  });
});

describe("permission matrix", () => {
  const roles = {
    admin: caller(user("a", "PLATFORM_ADMIN")),
    centre: caller(user("c", "COLLECTION_CENTRE_MANAGER")),
    shelter: caller(user("s", "SHELTER_MANAGER")),
    volunteer: caller(user("v", "VOLUNTEER")),
    viewer: caller(user("o", "OPERATIONS_VIEWER")),
  };
  const cases: [keyof typeof roles, Parameters<typeof can>[1], Parameters<typeof can>[2], boolean][] = [
    ["admin", "admin", {}, true],
    ["admin", "shelter.manage", { shelterId: "anything" }, true],
    ["centre", "centre.manage", { centreId: "harbor" }, true],
    ["centre", "centre.manage", { centreId: "ridge" }, false],
    ["centre", "shelter.manage", { shelterId: "pinecrest" }, false],
    ["shelter", "shelter.manage", { shelterId: "pinecrest" }, true],
    ["shelter", "shelter.manage", { shelterId: "cedarvale" }, false],
    ["shelter", "route.confirm", { shelterId: "pinecrest" }, true],
    ["shelter", "centre.manage", { centreId: "harbor" }, false],
    ["volunteer", "reservation.claim", {}, true],
    ["volunteer", "shelter.manage", { shelterId: "pinecrest" }, false],
    ["viewer", "read", {}, true],
    ["viewer", "reservation.claim", {}, false],
    ["viewer", "admin", {}, false],
  ];
  for (const [who, action, scope, expected] of cases) {
    test(`${who} ${expected ? "can" : "cannot"} ${action} ${JSON.stringify(scope)}`, () => {
      expect(can(roles[who], action, scope)).toBe(expected);
    });
  }
});

describe("routes enforce ownership", () => {
  test("a shelter manager cannot update another shelter's counts", async () => {
    const { deps, people } = await world();
    const body = { occupancy: 5, stock: { BLANKET: 1, JACKET: 0 }, expectedVersion: 0 };
    expect((await route(deps, caller(people.shelter), "PUT", "/v1/shelters/cedarvale/counts", body)).status).toBe(403);
    expect((await route(deps, caller(people.shelter), "PUT", "/v1/shelters/pinecrest/counts", body)).status).toBe(200);
  });

  test("a stale shelter version is a conflict, not an overwrite", async () => {
    const { deps, people } = await world();
    const body = { occupancy: 5, stock: { BLANKET: 1, JACKET: 0 }, expectedVersion: 0 };
    await route(deps, caller(people.shelter), "PUT", "/v1/shelters/pinecrest/counts", body);
    expect((await route(deps, caller(people.shelter), "PUT", "/v1/shelters/pinecrest/counts", body)).status).toBe(409);
  });

  test("a centre manager records donations only at their own centre", async () => {
    const { deps, people } = await world();
    const d = { intakeId: "in-1", item: "THERMAL_BLANKET", quantity: 10 };
    expect((await route(deps, caller(people.centre), "POST", "/v1/centres/ridge/donations", d)).status).toBe(403);
    expect((await route(deps, caller(people.volunteer), "POST", "/v1/centres/harbor/donations", d)).status).toBe(403);
    expect((await route(deps, caller(people.centre), "POST", "/v1/centres/harbor/donations", d)).status).toBe(201);
  });

  test("a claim is always made in the caller's own name", async () => {
    const { deps, fake, people } = await world();
    fake.put({
      pk: "CENTRE#harbor",
      sk: "ITEM#THERMAL_BLANKET",
      available: 10,
      held: 0,
      collected: 0,
      delivered: 0,
      version: 1,
    });
    const res = await route(deps, caller(people.volunteer), "POST", "/v1/reservations", {
      requestId: "r1",
      centreId: "harbor",
      item: "THERMAL_BLANKET",
      quantity: 2,
      shelterId: "pinecrest",
      volunteerId: "someone-else",
    });
    expect(res.status).toBe(201);
    expect((await getReservation(deps.doc, deps.table, "r1"))!.volunteerId).toBe("volunteer");
  });

  test("only the volunteer or that centre's staff can act on a reservation", async () => {
    const { deps, fake, people } = await world();
    fake.put({
      pk: "CENTRE#harbor",
      sk: "ITEM#THERMAL_BLANKET",
      available: 10,
      held: 0,
      collected: 0,
      delivered: 0,
      version: 1,
    });
    await route(deps, caller(people.volunteer), "POST", "/v1/reservations", {
      requestId: "r1",
      centreId: "harbor",
      item: "THERMAL_BLANKET",
      quantity: 2,
      shelterId: "pinecrest",
    });
    const other = caller(user("v2", "VOLUNTEER"));
    const otherCentre = caller(user("c2", "COLLECTION_CENTRE_MANAGER", { centreIds: ["ridge"] }));
    expect((await route(deps, other, "POST", "/v1/reservations/r1/cancel", {})).status).toBe(403);
    expect((await route(deps, otherCentre, "POST", "/v1/reservations/r1/collect", {})).status).toBe(403);
    expect((await route(deps, caller(people.centre), "POST", "/v1/reservations/r1/collect", {})).status).toBe(200);
  });

  test("intake (which holds donor references) is visible only to that centre's staff", async () => {
    const { deps, people } = await world();
    expect((await route(deps, caller(people.volunteer), "GET", "/v1/centres/harbor/intake", {})).status).toBe(403);
    expect((await route(deps, caller(people.viewer), "GET", "/v1/centres/harbor/intake", {})).status).toBe(403);
    expect((await route(deps, caller(people.centre), "GET", "/v1/centres/harbor/intake", {})).status).toBe(200);
  });

  test("registering a centre twice never overwrites it", async () => {
    const { deps, people } = await world();
    const a = caller(people.admin);
    const body = { centreId: "north", name: "North" };
    const [x, y] = await Promise.all([
      route(deps, a, "POST", "/v1/centres", body),
      route(deps, a, "POST", "/v1/centres", { ...body, name: "Other" }),
    ]);
    expect([x.status, y.status].toSorted((p, q) => p - q)).toEqual([201, 409]);
  });

  test("operations viewers can read but not change anything", async () => {
    const { deps, people } = await world();
    const v = caller(people.viewer);
    expect((await route(deps, v, "GET", "/v1/summary", {})).status).toBe(200);
    expect((await route(deps, v, "GET", "/v1/centres", {})).status).toBe(200);
    expect(
      (
        await route(deps, v, "POST", "/v1/reservations", {
          requestId: "r",
          centreId: "harbor",
          item: "X",
          shelterId: "pinecrest",
        })
      ).status,
    ).toBe(403);
    expect((await route(deps, v, "GET", "/v1/users", {})).status).toBe(403);
    expect((await route(deps, v, "PUT", "/v1/config/demand-policy", {})).status).toBe(403);
  });
});

describe("intake accounting", () => {
  test("a donation adds no stock until it passes the intake check, and is counted once", async () => {
    const { deps, fake, people } = await world();
    const m = caller(people.centre);
    await route(deps, m, "POST", "/v1/centres/harbor/donations", {
      intakeId: "in-1",
      item: "THERMAL_BLANKET",
      quantity: 10,
    });
    expect(fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")).toBeUndefined();

    const bad = await route(deps, m, "POST", "/v1/centres/harbor/intake/in-1/process", { accepted: 8, rejected: 1 });
    expect(bad.status).toBe(400); // 8 + 1 ≠ 10
    const noReason = await route(deps, m, "POST", "/v1/centres/harbor/intake/in-1/process", {
      accepted: 8,
      rejected: 2,
    });
    expect(noReason.status).toBe(400);

    const [a, b] = await Promise.all([
      route(deps, m, "POST", "/v1/centres/harbor/intake/in-1/process", { accepted: 8, rejected: 2, reasons: ["torn"] }),
      route(deps, m, "POST", "/v1/centres/harbor/intake/in-1/process", { accepted: 8, rejected: 2, reasons: ["torn"] }),
    ]);
    expect([a.status, b.status].toSorted((p, q) => p - q)).toEqual([200, 409]);
    expect(fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")).toMatchObject({ available: 8, held: 0, version: 1 });

    const moves = await route(deps, m, "GET", "/v1/centres/harbor/movements", {});
    expect((moves.body as { movements: unknown[] }).movements).toHaveLength(1);
  });

  test("a retried donation is idempotent; a different one with the same id is refused", async () => {
    const { deps, people } = await world();
    const m = caller(people.centre);
    const d = { intakeId: "in-1", item: "WINTER_COAT", quantity: 4 };
    expect((await route(deps, m, "POST", "/v1/centres/harbor/donations", d)).status).toBe(201);
    expect((await route(deps, m, "POST", "/v1/centres/harbor/donations", d)).status).toBe(200);
    expect((await route(deps, m, "POST", "/v1/centres/harbor/donations", { ...d, quantity: 5 })).status).toBe(409);
  });

  test("every stock change leaves an audit record without personal details", async () => {
    const { deps, people } = await world();
    const m = caller(people.centre);
    await route(deps, m, "POST", "/v1/centres/harbor/donations", {
      intakeId: "in-1",
      item: "THERMAL_BLANKET",
      quantity: 3,
      donorRef: "Mrs Example, 555-0100",
    });
    await route(deps, m, "POST", "/v1/centres/harbor/intake/in-1/process", { accepted: 3, rejected: 0 });
    const audit = await route(deps, caller(people.admin), "GET", "/v1/audit", {});
    const events = (audit.body as { events: { action: string; detail: unknown }[] }).events;
    expect(events.map((e) => e.action).toSorted(byText)).toEqual(["donation.record", "intake.process"]);
    expect(JSON.stringify(events)).not.toContain("555-0100");
  });
});

describe("reservation history", () => {
  test("the claim transaction keeps its conditional writes first, history last", () => {
    const items = buildClaimTransaction(
      "blanketrun",
      {
        requestId: "u1",
        centreId: "harbor",
        item: "THERMAL_BLANKET",
        quantity: 12,
        volunteerId: "v",
        shelterId: "pinecrest",
        vehicleId: "BR-01",
      },
      0,
    );
    expect(items[0]!.Update!.ConditionExpression).toBe("available >= :q");
    expect(items[1]!.Put!.ConditionExpression).toBe("attribute_not_exists(pk)");
    expect(items[2]!.Update!.UpdateExpression).toBe("ADD inbound_BLANKET :q");
    expect(items[3]!.Update!.ConditionExpression).toBe(
      "freeSlots >= :n AND (attribute_not_exists(#st) OR #st = :available)",
    );
    expect(items.at(-2)!.Put!.Item).toMatchObject({ type: "MOVEMENT", kind: "RESERVED", quantity: 12 });
    expect(items.at(-1)!.Put!.Item).toMatchObject({ type: "AUDIT", action: "reservation.reserved" });
  });
});

describe("administration", () => {
  test("invitations create a Cognito user in the right group, scoped to real shelters", async () => {
    const { deps, idp, people } = await world();
    const a = caller(people.admin);
    const bad = await route(deps, a, "POST", "/v1/users", {
      email: "m@example.org",
      name: "M",
      role: "SHELTER_MANAGER",
      shelterIds: ["nowhere"],
    });
    expect(bad.status).toBe(400);
    const res = await route(deps, a, "POST", "/v1/users", {
      email: "m@example.org",
      name: "M",
      role: "SHELTER_MANAGER",
      shelterIds: ["pinecrest"],
    });
    expect(res.status).toBe(201);
    expect(idp.groups.get("sub-1")).toEqual(["shelter_manager"]);
    expect(await deps.users.get("sub-1")).toMatchObject({ status: "INVITED", shelterIds: ["pinecrest"] });
    expect(
      (
        await route(deps, caller(people.shelter), "POST", "/v1/users", {
          email: "x@example.org",
          name: "X",
          role: "PLATFORM_ADMIN",
        })
      ).status,
    ).toBe(403);
  });

  test("an access request is approved once, even if two admins click", async () => {
    const { deps, idp, people } = await world();
    await deps.requests.create(
      { id: "req-1", name: "V", email: "v@example.org", note: "", status: "PENDING", createdAt: "t" },
      3600,
    );
    const a = caller(people.admin);
    const [x, y] = await Promise.all([
      route(deps, a, "POST", "/v1/access-requests/req-1/approve", {}),
      route(deps, a, "POST", "/v1/access-requests/req-1/approve", {}),
    ]);
    expect([x.status, y.status].toSorted((p, q) => p - q)).toEqual([201, 409]);
    expect(idp.invited).toHaveLength(1);
    expect((await deps.requests.listPending()).requests).toHaveLength(0);
  });

  test("suspending a user signs them out everywhere and blocks the next request", async () => {
    const { deps, idp, people } = await world();
    const res = await route(deps, caller(people.admin), "PATCH", "/v1/users/volunteer", { status: "SUSPENDED" });
    expect(res.status).toBe(200);
    expect(idp.calls).toContain("signout:volunteer@example.org");
    expect(await resolveCaller(deps.users, { sub: "volunteer", groups: ["volunteer"] })).toMatchObject({ ok: false });
  });

  test("a status or scope change and its audit entry commit together, or not at all", async () => {
    const { deps, fake, people } = await world();
    const a = caller(people.admin);
    const audits = () => [...fake.items.values()].filter((i) => i.action === "user.update");
    const scopes = () =>
      [...fake.items.values()]
        .filter((i) => i.pk === "USER#shelter" && String(i.sk).startsWith("SCOPE#"))
        .map((i) => i.sk);

    // The write fails: neither the scope nor the audit entry changes.
    fake.failNext("TransactWrite");
    expect(await threw(route(deps, a, "PATCH", "/v1/users/shelter", { shelterIds: ["cedarvale"] }))).toBe(true);
    expect(scopes()).toEqual(["SCOPE#SHELTER#pinecrest"]);
    expect(audits()).toHaveLength(0);

    fake.failNext("TransactWrite");
    expect(await threw(route(deps, a, "PATCH", "/v1/users/volunteer", { status: "SUSPENDED" }))).toBe(true);
    expect((await deps.users.get("volunteer"))!.status).toBe("ACTIVE");
    expect(audits()).toHaveLength(0);

    // It succeeds: both are there, and the scope rows are exactly the new set.
    const ok = await route(deps, a, "PATCH", "/v1/users/shelter", { shelterIds: ["cedarvale", "pinecrest"] });
    expect(ok.status).toBe(200);
    expect(scopes().toSorted(byText)).toEqual(["SCOPE#SHELTER#cedarvale", "SCOPE#SHELTER#pinecrest"]);
    expect(audits()).toHaveLength(1);
    expect(audits()[0]!.detail).toMatchObject({ shelterIds: ["cedarvale", "pinecrest"] });
  });

  test("two admins editing one user's scopes at once: one wins, the other gets 409", async () => {
    const { deps, fake, people } = await world();
    const a = caller(people.admin);
    const [x, y] = await Promise.all([
      // Both admins loaded the same screen (version 0).
      route(deps, a, "PATCH", "/v1/users/shelter", { shelterIds: ["cedarvale"], expectedVersion: 0 }),
      route(deps, a, "PATCH", "/v1/users/shelter", { shelterIds: ["pinecrest", "cedarvale"], expectedVersion: 0 }),
    ]);
    expect([x.status, y.status].toSorted((p, q) => p - q)).toEqual([200, 409]);
    expect([...fake.items.values()].filter((i) => i.action === "user.update")).toHaveLength(1);
  });

  test("a request decision and its audit entry commit together", async () => {
    const { deps, fake, people } = await world();
    await deps.requests.create(
      {
        id: "req-9",
        name: "R",
        email: "r@example.org",
        note: "",
        status: "PENDING",
        createdAt: "2026-12-19T00:00:00.000Z",
      },
      3600,
    );
    fake.failNext("TransactWrite");
    expect(await threw(route(deps, caller(people.admin), "POST", "/v1/access-requests/req-9/reject", {}))).toBe(true);
    expect((await deps.requests.get("req-9"))!.status).toBe("PENDING");
    expect([...fake.items.values()].filter((i) => String(i.action).startsWith("access_request."))).toHaveLength(0);
    expect((await route(deps, caller(people.admin), "POST", "/v1/access-requests/req-9/reject", {})).status).toBe(200);
    expect([...fake.items.values()].filter((i) => i.action === "access_request.reject")).toHaveLength(1);
  });

  test("an invitation's profile and audit entry commit together", async () => {
    const { deps, fake, idp, people } = await world();
    fake.failNext("TransactWrite");
    const res = await route(deps, caller(people.admin), "POST", "/v1/users", {
      email: "new@example.org",
      name: "New",
      role: "VOLUNTEER",
    });
    expect(res.status).toBe(503);
    // Neither half survives: the Cognito account is deleted too.
    expect(idp.deleted).toHaveLength(1);
    expect([...fake.items.values()].filter((i) => i.action === "user.invite")).toHaveLength(0);
    expect([...fake.items.values()].filter((i) => i.sk === "PROFILE" && i.email === "new@example.org")).toHaveLength(0);
  });

  test("suspension stands even if Cognito sign-out fails, and the admin is told", async () => {
    const { deps, idp, people } = await world();
    idp.globalSignOut = () => Promise.reject(new Error("cognito down"));
    const res = await route(deps, caller(people.admin), "PATCH", "/v1/users/volunteer", { status: "SUSPENDED" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sessionsEnded: false, user: { status: "SUSPENDED" } });
  });

  test("the demand policy is validated and versioned", async () => {
    const { deps, people } = await world();
    const a = caller(people.admin);
    const current = (await route(deps, a, "GET", "/v1/config/demand-policy", {})).body as {
      policy: Record<string, unknown>;
    };
    const broken = await route(deps, a, "PUT", "/v1/config/demand-policy", {
      policy: { ...current.policy, bands: [] },
    });
    expect(broken.status).toBe(400);
    const next = { ...current.policy, version: "test-2" };
    expect((await route(deps, a, "PUT", "/v1/config/demand-policy", { policy: next })).status).toBe(200);
    expect(
      ((await route(deps, a, "GET", "/v1/config/demand-policy", {})).body as { policy: { version: string } }).policy
        .version,
    ).toBe("test-2");
  });
});

test("the clock is the server's", () => {
  expect(new Date(NOW).toISOString()).toBe("2026-12-19T12:00:00.000Z");
});
