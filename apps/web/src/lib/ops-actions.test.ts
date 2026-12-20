import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import { ApiError } from "./api-session";
import { setApiFetchForTests } from "./live-api";

/**
 * The live actions against a stubbed API: they must report what the server
 * answered, and never a success it didn't confirm.
 */
type Call = { path: string; method: string; body?: unknown };
let calls: Call[] = [];
let answer: (call: Call) => unknown = () => ({});

setApiFetchForTests((async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const call = { path, method: init.method ?? "GET", body: init.body };
  calls.push(call);
  const out = answer(call);
  if (out instanceof ApiError) throw out;
  return out;
}) as never);

const { opsActions } = await import("./ops-actions");
const { useVillageStore } = await import("@/store/village-store");

afterAll(() => setApiFetchForTests(null));

beforeEach(() => {
  calls = [];
  answer = () => ({});
});

describe("live claims", () => {
  test("the API decides; the volunteer id from the page is never sent", async () => {
    answer = () => ({ status: 201, reservation: {} });
    const ops = opsActions(true);
    const r = await ops.claim({
      requestId: "req-1",
      centreId: "harbor",
      item: "THERMAL_BLANKET",
      quantity: 3,
      volunteerId: "someone-else",
      shelterId: "pinecrest",
    });
    expect(r).toEqual({ kind: "reserved" });
    expect(calls).toEqual([
      {
        path: "/v1/reservations",
        method: "POST",
        body: { requestId: "req-1", centreId: "harbor", item: "THERMAL_BLANKET", quantity: 3, shelterId: "pinecrest" },
      },
    ]);
  });

  test("a retry of the same request is reported as a duplicate, not a second hold", async () => {
    answer = () => ({ status: 200, reservation: {}, duplicate: true });
    expect(
      await opsActions(true).claim({
        requestId: "req-1",
        centreId: "c",
        item: "THERMAL_BLANKET",
        quantity: 1,
        volunteerId: "",
        shelterId: "s",
      }),
    ).toEqual({
      kind: "duplicate",
    });
  });

  test("409s explain what happened and hold nothing", async () => {
    const ops = opsActions(true);
    const req = {
      requestId: "r",
      centreId: "c",
      item: "THERMAL_BLANKET",
      quantity: 99,
      volunteerId: "",
      shelterId: "s",
    };
    answer = () => new ApiError(409, "INSUFFICIENT_STOCK");
    expect(await ops.claim(req)).toEqual({ kind: "conflict", available: null });
    answer = () => new ApiError(409, "VEHICLE_UNAVAILABLE");
    expect(await ops.claim(req)).toEqual({ kind: "invalid", reason: "That van is full or out of service." });
    answer = () => new ApiError(0, "offline");
    expect((await ops.claim(req)).kind).toBe("invalid");
  });
});

describe("live writes never claim an unconfirmed success", () => {
  test("a refused handover reports the API's reason", async () => {
    answer = () => new ApiError(403, "The shelter PIN does not match.");
    expect(await opsActions(true).deliver("r1", "1234")).toEqual({
      ok: false,
      message: "The shelter PIN does not match.",
    });
    expect(calls[0]).toEqual({ path: "/v1/reservations/r1/deliver", method: "POST", body: { pin: "1234" } });
  });

  test("a network failure says nothing was saved", async () => {
    answer = () => new ApiError(0, "x");
    const r = await opsActions(true).collect("r1");
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Nothing was saved");
  });

  test("donations get a fresh idempotency key per submission", async () => {
    const ops = opsActions(true);
    await ops.addDonation("harbor", "WINTER_COAT", 10, "D-1");
    await ops.addDonation("harbor", "WINTER_COAT", 10, "D-1");
    const ids = calls.map((c) => (c.body as { intakeId: string }).intakeId);
    expect(ids[0]).toMatch(/^in-/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  test("demand decisions carry tonight's period and the revision the manager saw", async () => {
    useVillageStore.setState({
      needs: { pinecrest: { periodKey: "2026-12-20", revision: 4 } as never },
    });
    await opsActions(true).decideNeed("pinecrest", "BLANKET", { kind: "accept" });
    expect(calls[0]).toEqual({
      path: "/v1/shelters/pinecrest/needs/2026-12-20/decision",
      method: "POST",
      body: { item: "BLANKET", expectedRevision: 4, kind: "accept" },
    });
    // No suggestion for tonight: nothing is sent.
    calls = [];
    const r = await opsActions(true).decideNeed("cedarvale", "BLANKET", { kind: "accept" });
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  test("count updates send the version on screen, so a stale edit gets the API's 409", async () => {
    useVillageStore.setState({ shelters: [{ id: "pinecrest", version: 7 } as never] });
    answer = () => new ApiError(409, "The shelter was updated by someone else. Reload and try again.");
    const r = await opsActions(true).updateShelterCounts("pinecrest", 30, { BLANKET: 1, JACKET: 2 });
    expect(r).toEqual({ ok: false, message: "The shelter was updated by someone else. Reload and try again." });
    expect((calls[0]!.body as { expectedVersion: number }).expectedVersion).toBe(7);
  });
});
