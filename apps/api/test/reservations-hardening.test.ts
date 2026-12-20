import { describe, expect, test } from "bun:test";

import { sweepExpiredHolds } from "../src/handlers/release-expired-holds";
import {
  claim,
  collect,
  deliver,
  getReservation,
  reduceHeldReservation,
  release,
} from "../src/reservations/dynamo-reservations";
import { PIN_LIMITS, hashPin, legacyPinHash, verifyPin } from "../src/security/pin";
import { acquireLock, withLock } from "../src/store/lease-lock";
import { fakeDoc, FakeError } from "./fake-dynamo";

const T = "blanketrun";
const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const LATER = NOW + 16 * 60_000; // past the 15-minute hold
const FAST = { N: 2 ** 10, r: 8, p: 1 };

function seed(available = 10) {
  const { fake, doc } = fakeDoc();
  fake.put({
    pk: "CENTRE#harbor",
    sk: "ITEM#THERMAL_BLANKET",
    available,
    held: 0,
    collected: 0,
    delivered: 0,
    version: 0,
  });
  fake.put({ pk: "SHELTER#pinecrest", sk: "PROFILE", shelterId: "pinecrest", inbound_BLANKET: 0, stock_BLANKET: 0 });
  return { fake, doc };
}

const req = (requestId: string, quantity: number, extra: Record<string, unknown> = {}) => ({
  requestId,
  centreId: "harbor",
  item: "THERMAL_BLANKET",
  quantity,
  shelterId: "pinecrest",
  volunteerId: "vol-1",
  ...extra,
});

const line = (fake: ReturnType<typeof seed>["fake"]) => fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")!;

describe("a delivery and a manager's count update can't overwrite each other", () => {
  test("a delivery bumps the shelter version, so counts loaded before it are refused", async () => {
    const { fake, doc } = seed(10);
    const shelter = fake.get("SHELTER#pinecrest", "PROFILE")!;
    fake.put({ ...shelter, version: 3, handoverPinHash: await hashPin("4821", FAST) });
    await claim(doc, T, req("d1", 4), NOW);
    await collect(doc, T, (await getReservation(doc, T, "d1"))!, NOW + 1000, "vol-1");
    expect(await deliver(doc, T, (await getReservation(doc, T, "d1"))!, "4821", NOW + 2000, "vol-1")).toBe("ok");
    const after = fake.get("SHELTER#pinecrest", "PROFILE")!;
    expect(after.stock_BLANKET).toBe(4);
    expect(after.version).toBe(4);
  });
});

describe("van slots stay consistent when a hold is reduced", () => {
  test("reducing a hold on a van gives the van back the slots it no longer needs", async () => {
    const { fake, doc } = seed(20);
    fake.put({
      pk: "VEHICLE#van1",
      sk: "PROFILE",
      vehicleId: "van1",
      status: "AVAILABLE",
      capacitySlots: 40,
      freeSlots: 40,
    });
    await claim(doc, T, req("v1", 10, { vehicleId: "van1" }), NOW);
    const afterClaim = fake.get("VEHICLE#van1", "PROFILE")!.freeSlots as number;
    expect(afterClaim).toBeLessThan(40);
    const held = (await getReservation(doc, T, "v1"))!;
    expect(await reduceHeldReservation(doc, T, held, 4, "manager", NOW + 60_000)).toBe("ok");
    expect(fake.get("VEHICLE#van1", "PROFILE")!.freeSlots).toBeGreaterThan(afterClaim);
    const reduced = (await getReservation(doc, T, "v1"))!;
    expect(await release(doc, T, reduced, "CANCELLED", NOW + 120_000, "vol-1")).toBe(true);
    // Before the fix the van ended with fewer slots than it started with.
    expect(fake.get("VEHICLE#van1", "PROFILE")!.freeSlots).toBe(40);
  });
});

describe("stock stays consistent when a hold changes under the sweeper", () => {
  test("a hold reduced after the sweeper read it returns only what it still holds", async () => {
    const { fake, doc } = seed(10);
    await claim(doc, T, req("h1", 8), NOW);
    const staleCopy = (await getReservation(doc, T, "h1"))!; // what the index showed the sweeper
    const fresh = (await getReservation(doc, T, "h1"))!;
    expect(await reduceHeldReservation(doc, T, fresh, 3, "manager", NOW + 60_000)).toBe("ok");
    expect(line(fake)).toMatchObject({ available: 7, held: 3 });

    expect(await release(doc, T, staleCopy, "EXPIRED", LATER)).toBe(true);
    // Before the fix this returned 8 (available 15): 5 blankets that do not exist.
    expect(line(fake)).toMatchObject({ available: 10, held: 0 });
    expect(fake.get("SHELTER#pinecrest", "PROFILE")!.inbound_BLANKET).toBe(0);
  });

  test("collect with a stale copy moves only the current quantity", async () => {
    const { fake, doc } = seed(10);
    await claim(doc, T, req("h1", 6), NOW);
    const stale = (await getReservation(doc, T, "h1"))!;
    await reduceHeldReservation(doc, T, stale, 4, "manager", NOW);
    expect(await collect(doc, T, stale, NOW + 1_000)).toBe("ok");
    expect(line(fake)).toMatchObject({ available: 6, held: 0, collected: 4 });
  });

  test("concurrent reductions, a cancel and the sweeper never drive held below zero or create stock", async () => {
    const { fake, doc } = seed(20);
    for (const id of ["a", "b", "c"]) await claim(doc, T, req(id, 6), NOW);
    const copies = await Promise.all(["a", "b", "c"].map((id) => getReservation(doc, T, id)));
    await Promise.all([
      reduceHeldReservation(doc, T, copies[0]!, 2, "m", NOW),
      release(doc, T, copies[0]!, "EXPIRED", LATER),
      release(doc, T, copies[1]!, "CANCELLED", LATER),
      release(doc, T, copies[1]!, "EXPIRED", LATER),
      sweepExpiredHolds(doc, T, LATER, { canContinue: () => true }),
    ]);
    const l = line(fake);
    expect(l.held).toBeGreaterThanOrEqual(0);
    expect(Number(l.available) + Number(l.held)).toBe(20);
    expect(l).toMatchObject({ available: 20, held: 0 });
  });
});

describe("claim idempotency", () => {
  test("same request id and content: the original reservation; different content: 409", async () => {
    const { fake, doc } = seed(10);
    expect((await claim(doc, T, req("r1", 4), NOW)).status).toBe(201);
    const again = await claim(doc, T, req("r1", 4), NOW + 1_000);
    expect(again).toMatchObject({ status: 200, duplicate: true });
    const different = await claim(doc, T, req("r1", 4, { shelterId: "other" }), NOW + 2_000);
    expect(different).toEqual({ status: 409, error: "REQUEST_ID_IN_USE" });
    expect(line(fake)).toMatchObject({ available: 6, held: 4 });
  });

  test("a closed shelter or an out-of-service van takes no new claims", async () => {
    const { fake, doc } = seed(10);
    fake.put({ ...fake.get("SHELTER#pinecrest", "PROFILE")!, active: false });
    expect((await claim(doc, T, req("r1", 2), NOW)).status).toBe(400);
    fake.put({ ...fake.get("SHELTER#pinecrest", "PROFILE")!, active: true });
    fake.put({ pk: "VEHICLE#BR-01", sk: "PROFILE", freeSlots: 10, status: "OUT_OF_SERVICE" });
    expect(await claim(doc, T, req("r2", 2, { vehicleId: "BR-01" }), NOW)).toEqual({
      status: 409,
      error: "VEHICLE_UNAVAILABLE",
    });
    expect(line(fake)).toMatchObject({ available: 10, held: 0 });
  });
});

describe("expired-hold sweep", () => {
  test("pages through every expired hold and releases each exactly once", async () => {
    const { fake, doc } = seed(100);
    for (let i = 0; i < 25; i++) await claim(doc, T, req(`h${i}`, 2), NOW);
    const [a, b] = await Promise.all([
      sweepExpiredHolds(doc, T, LATER, { canContinue: () => true, pageSize: 7 }),
      sweepExpiredHolds(doc, T, LATER, { canContinue: () => true, pageSize: 7 }),
    ]);
    expect(a.released + b.released).toBe(25);
    expect(line(fake)).toMatchObject({ available: 100, held: 0 });
    // Every release wrote its movement and audit record.
    const moves = [...fake.items.values()].filter((i) => i.type === "MOVEMENT" && i.kind === "RELEASED");
    expect(moves).toHaveLength(25);
  });

  test("one failing release does not stop the others, and is retried next time", async () => {
    const { fake, doc } = seed(10);
    for (const id of ["a", "b", "c"]) await claim(doc, T, req(id, 2), NOW);
    fake.failNext("TransactWrite", new FakeError("InternalServerError", "boom"));
    const first = await sweepExpiredHolds(doc, T, LATER, { canContinue: () => true });
    expect(first).toMatchObject({ found: 3, released: 2, failed: 1 });
    const second = await sweepExpiredHolds(doc, T, LATER + 60_000, { canContinue: () => true });
    expect(second).toMatchObject({ found: 1, released: 1, failed: 0 });
    expect(line(fake)).toMatchObject({ available: 10, held: 0 });
  });

  test("stops when the budget runs out and leaves the rest for the next minute", async () => {
    const { doc } = seed(10);
    for (const id of ["a", "b", "c"]) await claim(doc, T, req(id, 2), NOW);
    let budget = 2;
    const r = await sweepExpiredHolds(doc, T, LATER, { canContinue: () => budget-- > 0 });
    expect(r.truncated).toBe(true);
    expect(r.released).toBeLessThan(3);
  });

  test("a sweep already running holds the lease; a second one skips", async () => {
    const { doc } = seed(10);
    await acquireLock(doc, T, "reservation-cleanup");
    const r = await withLock(doc, T, "reservation-cleanup", async () => "ran");
    expect(r.ok).toBe(false);
  });
});

describe("handover PIN", () => {
  test("scrypt hashes are salted: one PIN, two different hashes, both verify", async () => {
    const a = await hashPin("4821", FAST);
    const b = await hashPin("4821", FAST);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$1024$8$1$")).toBe(true);
    expect(await verifyPin(a, "s", "4821")).toEqual({ ok: true, needsRehash: true });
    expect((await verifyPin(a, "s", "4822")).ok).toBe(false);
    expect((await verifyPin("scrypt$garbage", "s", "4821")).ok).toBe(false);
  });

  test("legacy SHA-256 hashes still verify and are flagged for rehash", async () => {
    const legacy = legacyPinHash("pinecrest", "4821");
    expect(await verifyPin(legacy, "pinecrest", "4821")).toEqual({ ok: true, needsRehash: true });
    expect((await verifyPin(legacy, "pinecrest", "1111")).ok).toBe(false);
  });

  async function collected(pinHash: string) {
    const { fake, doc } = seed(10);
    fake.put({ ...fake.get("SHELTER#pinecrest", "PROFILE")!, handoverPinHash: pinHash });
    await claim(doc, T, req("h1", 4), NOW);
    await collect(doc, T, (await getReservation(doc, T, "h1"))!, NOW + 1_000);
    return { fake, doc, r: (await getReservation(doc, T, "h1"))! };
  }

  test("wrong PINs lock the caller out after the limit, even with the right PIN", async () => {
    const { doc, r } = await collected(await hashPin("4821", FAST));
    for (let i = 1; i < PIN_LIMITS.perCaller; i++) {
      expect(await deliver(doc, T, r, "0000", NOW + 2_000, "vol-1")).toBe("pin-mismatch");
    }
    expect(await deliver(doc, T, r, "0000", NOW + 2_000, "vol-1")).toBe("pin-locked");
    expect(await deliver(doc, T, r, "4821", NOW + 3_000, "vol-1")).toBe("pin-locked");
    // After the lockout window the right PIN works.
    expect(await deliver(doc, T, r, "4821", NOW + 3_000 + PIN_LIMITS.lockMs, "vol-1")).toBe("ok");
  });

  test("parallel wrong PINs from one caller: no more than the limit are ever checked", async () => {
    const { doc, r } = await collected(await hashPin("4821", FAST));
    const outcomes = await Promise.all(
      Array.from({ length: 12 }, () => deliver(doc, T, r, "0000", NOW + 2_000, "vol-1")),
    );
    // Before the fix all 12 passed the lock check and were verified.
    expect(outcomes.filter((o) => o === "pin-mismatch").length).toBeLessThan(PIN_LIMITS.perCaller);
    expect(outcomes.filter((o) => o === "pin-locked").length).toBeGreaterThanOrEqual(12 - PIN_LIMITS.perCaller + 1);
    expect(await deliver(doc, T, r, "4821", NOW + 3_000, "vol-1")).toBe("pin-locked");
  });

  test("correct PINs don't use up the shelter-wide budget", async () => {
    const { fake, doc } = await collected(await hashPin("4821", FAST));
    // Each correct PIN hands its attempt back, so the counter returns to 0
    // every time (otherwise 20 honest deliveries would lock the shelter).
    for (let i = 0; i < 3; i++) {
      await claim(doc, T, req(`ok${i}`, 1), NOW);
      await collect(doc, T, (await getReservation(doc, T, `ok${i}`))!, NOW + 1_000);
      expect(await deliver(doc, T, (await getReservation(doc, T, `ok${i}`))!, "4821", NOW + 2_000, `vol-${i}`)).toBe(
        "ok",
      );
      expect(Number(fake.get("PINGUARD#pinecrest", "ALL")?.failures ?? 0)).toBe(0);
    }
    expect(Number(fake.get("PINGUARD#pinecrest", "ALL")?.failures ?? 0)).toBe(0);
  });

  test("many callers guessing together lock the shelter", async () => {
    const { doc, r } = await collected(await hashPin("4821", FAST));
    let locked = false;
    for (let i = 0; i < PIN_LIMITS.perShelter; i++) {
      const out = await deliver(doc, T, r, "0000", NOW + 2_000, `guesser-${i}`);
      locked ||= out === "pin-locked";
    }
    expect(locked).toBe(true);
    expect(await deliver(doc, T, r, "4821", NOW + 3_000, "honest-volunteer")).toBe("pin-locked");
  });

  test("a correct legacy PIN delivers and upgrades the stored hash to scrypt", async () => {
    const { fake, doc, r } = await collected(legacyPinHash("pinecrest", "4821"));
    expect(await deliver(doc, T, r, "4821", NOW + 2_000, "vol-1")).toBe("ok");
    const stored = String(fake.get("SHELTER#pinecrest", "PROFILE")!.handoverPinHash);
    expect(stored.startsWith("scrypt$131072$8$1$")).toBe(true);
    expect(line(fake)).toMatchObject({ collected: 0, delivered: 4 });
    expect(fake.get("SHELTER#pinecrest", "PROFILE")!.stock_BLANKET).toBe(4);
  });
});
