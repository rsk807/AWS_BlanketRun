import { describe, expect, test } from "bun:test";

import { route } from "../src/http/router";
import { caller, world } from "./helpers";

const invite = { email: "m@example.org", name: "M", role: "SHELTER_MANAGER", shelterIds: ["pinecrest"] };
const request = {
  id: "req-1",
  name: "V",
  email: "v@example.org",
  note: "",
  status: "PENDING" as const,
  createdAt: "t",
};

describe("an invitation that fails part-way leaves nothing behind", () => {
  test("if the profile can't be written, the new Cognito account is deleted (503)", async () => {
    const { deps, idp, people } = await world();
    const realCreate = deps.users.create.bind(deps.users);
    deps.users = { ...deps.users, create: () => Promise.reject(new Error("DynamoDB unavailable")) };
    const res = await route(deps, caller(people.admin), "POST", "/v1/users", invite);
    expect(res.status).toBe(503);
    expect(idp.deleted).toEqual(["sub-1"]);
    expect(idp.invited).toHaveLength(0);
    expect(await deps.users.get("sub-1")).toBeNull();
    // The address can be invited again straight away.
    deps.users = { ...deps.users, create: realCreate };
    const again = await route(deps, caller(people.admin), "POST", "/v1/users", invite);
    expect(again.status).toBe(201);
  });

  test("a duplicate email is still a 409 and deletes nothing", async () => {
    const { deps, idp, people } = await world();
    expect((await route(deps, caller(people.admin), "POST", "/v1/users", invite)).status).toBe(201);
    expect((await route(deps, caller(people.admin), "POST", "/v1/users", invite)).status).toBe(409);
    expect(idp.deleted).toEqual([]);
  });

  test("an approval whose invitation fails goes back in the queue", async () => {
    const { deps, idp, people } = await world();
    await deps.requests.create(request, 3600);
    idp.failInvite = true;
    const res = await route(deps, caller(people.admin), "POST", "/v1/access-requests/req-1/approve", {});
    expect(res.status).toBe(503);
    expect(await deps.requests.get("req-1")).toMatchObject({ status: "PENDING" });
    expect((await deps.requests.listPending()).requests.map((r) => r.id)).toEqual(["req-1"]);
    // A second request for the same email is still refused: the guard is back.
    expect(await deps.requests.create({ ...request, id: "req-2" }, 3600)).toBe("exists");
    idp.failInvite = false;
    // A retry comes later (the audit entry is keyed by time).
    const later = deps.nowMs() + 60_000;
    deps.nowMs = () => later;
    const retry = await route(deps, caller(people.admin), "POST", "/v1/access-requests/req-1/approve", {});
    expect(retry.status).toBe(201);
    expect(await deps.requests.get("req-1")).toMatchObject({ status: "APPROVED" });
  });

  test("an approval whose profile write fails deletes the account and reopens the request", async () => {
    const { deps, idp, people } = await world();
    await deps.requests.create(request, 3600);
    deps.users = { ...deps.users, create: () => Promise.reject(new Error("DynamoDB unavailable")) };
    const res = await route(deps, caller(people.admin), "POST", "/v1/access-requests/req-1/approve", {});
    expect(res.status).toBe(503);
    expect(idp.deleted).toEqual(["sub-1"]);
    expect(await deps.users.get("sub-1")).toBeNull();
    expect(await deps.requests.get("req-1")).toMatchObject({ status: "PENDING" });
  });

  test("only the approving admin's still-approved request can be reopened", async () => {
    const { deps, people } = await world();
    await deps.requests.create(request, 3600);
    const admin = people.admin.sub;
    const audit = { actor: admin, action: "x", target: "REQUEST#req-1", ref: "r", nowMs: 1 };
    expect(await deps.requests.reopen("req-1", admin, audit)).toBe(false);
    await deps.requests.decide("req-1", "APPROVED", admin, "t2", { ...audit, ref: "d" });
    expect(await deps.requests.reopen("req-1", "someone-else", { ...audit, ref: "r2" })).toBe(false);
    expect(await deps.requests.reopen("req-1", admin, { ...audit, ref: "r3" })).toBe(true);
  });
});
