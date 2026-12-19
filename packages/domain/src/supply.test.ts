import { describe, expect, test } from "bun:test";

import { detectColdWave } from "./cold-wave";
import { upcomingNights } from "./forecast";
import { planDemandChange } from "./mid-route";
import { applySuggestion, decideNeed, recordNeedDelivery } from "./need-record";
import {
  HOLD_MINUTES,
  checkVehicleCapacity,
  claimStock,
  collectReservation,
  deliverReservation,
  expiredHolds,
  reduceHold,
  releaseHold,
  type Reservation,
  type StockLine,
} from "./reservations";
import { calculateShelterDemand } from "./shelter-demand";
import { computeSupplyGap, type CentreStockInput } from "./stock-gap";
import { localToUtcMs, makeSnapshot, temps72 } from "./test-helpers";

function need(shelterId: string, occupancy: number, existing: { BLANKET: number; JACKET: number }, min = 6) {
  const calc = calculateShelterDemand({ occupancy, existing }, min);
  const out = applySuggestion(null, calc, {
    shelterId,
    periodKey: "2026-12-19",
    urgency: "HIGH",
    now: "t0",
    forecast: {
      source: "sample",
      periodStartLocal: "",
      periodEndLocal: "",
      minTemperatureC: min,
      minAtLocal: null,
      timezone: "Asia/Kolkata",
      retrievedAt: "t0",
      freshness: "FRESH",
    },
  });
  return out.record;
}

const centre = (id: string, blankets: number, held = 0, jackets = 0): CentreStockInput => ({
  centreId: id,
  available: { BLANKET: blankets, JACKET: jackets },
  held: { BLANKET: held, JACKET: 0 },
});

describe("global demand versus available stock", () => {
  // Tonight 6°C: 105 people need 210 blankets; shelters hold 70; centres have 130 free.
  const needs = [
    need("a", 50, { BLANKET: 40, JACKET: 50 }),
    need("b", 30, { BLANKET: 20, JACKET: 30 }),
    need("c", 25, { BLANKET: 10, JACKET: 25 }),
  ];

  test("the worked example: 210 required, 70 on hand, 140 additional, 130 free → 10 short", () => {
    const gap = computeSupplyGap(needs, [centre("n", 80), centre("h", 50)], []).BLANKET;
    expect(gap.totalRequirement).toBe(210);
    expect(gap.existingShelterStock).toBe(70);
    expect(gap.suggestedAdditional).toBe(140);
    expect(gap.centreAvailable).toBe(130);
    expect(gap.balanceIncludingPending).toBe(-10);
    // Nothing approved yet, so there is no approved shortage.
    expect(gap.approvedOutstanding).toBe(0);
    expect(gap.balanceApproved).toBe(130);
  });

  test("held stock is not counted as available", () => {
    const gap = computeSupplyGap(needs, [centre("n", 80, 25), centre("h", 50)], []).BLANKET;
    expect(gap.centreAvailable).toBe(130);
    expect(gap.centreHeld).toBe(25);
  });

  test("shelter stock is subtracted once, and inbound stock only covers its own shelter", () => {
    const approvedA = decideNeed(needs[0]!, "BLANKET", { kind: "accept" }, "u", "t1"); // 60
    const gap = computeSupplyGap(
      [approvedA, needs[1]!, needs[2]!],
      [centre("n", 100)],
      [
        { shelterId: "a", item: "BLANKET", quantity: 70 }, // 10 more than A needs
        { shelterId: "b", item: "BLANKET", quantity: 15 },
      ],
    ).BLANKET;
    expect(gap.approvedOutstanding).toBe(60);
    expect(gap.pendingSuggestions).toBe(80);
    expect(gap.reservedForDelivery).toBe(75);
    expect(gap.inboundExcess).toBe(10);
    expect(gap.uncoveredApproved).toBe(0);
    // b: 40 − 15 = 25, c: 40 → 65 uncovered; A's excess does not offset them.
    expect(gap.uncoveredIncludingPending).toBe(65);
    expect(gap.balanceIncludingPending).toBe(35);
  });

  test("deliveries against an approval reduce outstanding demand", () => {
    let a = decideNeed(needs[0]!, "BLANKET", { kind: "edit", quantity: 30 }, "u", "t1");
    a = recordNeedDelivery(a, "BLANKET", 18, "u", "t2");
    const gap = computeSupplyGap([a], [centre("n", 0)], []).BLANKET;
    expect(gap.approvedOutstanding).toBe(12);
    expect(gap.balanceApproved).toBe(-12);
  });
});

describe("cold-wave campaigns", () => {
  const retrievedAt = "2026-12-19T06:00:00.000Z";
  const now = localToUtcMs("2026-12-19T12:00");
  // Tonight ~12°C; the night after next drops to 3°C.
  const snapshot = makeSnapshot("2026-12-19", temps72(12, { 52: 7, 53: 3, 54: 4 }), { retrievedAt });

  test("a meaningful drop within 72 hours raises a campaign with a projected shortage", () => {
    const result = detectColdWave(
      [
        {
          shelterId: "pinecrest",
          occupancy: 54,
          existing: { BLANKET: 100, JACKET: 10 },
          utcOffsetSeconds: snapshot.utcOffsetSeconds,
          nights: upcomingNights(snapshot, now),
          retrievedAt,
          freshness: "FRESH",
        },
      ],
      { BLANKET: 0, JACKET: 30 },
      now,
    );
    if (!result.active) throw new Error(result.reason);
    expect(result.expectedMinC).toBe(3);
    expect(result.expectedPeriodKey).toBe("2026-12-20");
    expect(result.hoursAhead).toBe(30);
    expect(result.projectedAdditional).toEqual({ BLANKET: 8, JACKET: 44 });
    expect(result.projectedShortage).toEqual({ BLANKET: 8, JACKET: 14 });
  });

  test("steady weather or an expired forecast raises nothing", () => {
    const flat = makeSnapshot("2026-12-19", temps72(12), { retrievedAt });
    const input = {
      shelterId: "p",
      occupancy: 10,
      existing: { BLANKET: 0, JACKET: 0 },
      utcOffsetSeconds: flat.utcOffsetSeconds,
      nights: upcomingNights(flat, now),
      retrievedAt,
      freshness: "FRESH" as const,
    };
    expect(detectColdWave([input], { BLANKET: 0, JACKET: 0 }, now).active).toBe(false);
    const coldButExpired = { ...input, nights: upcomingNights(snapshot, now), freshness: "EXPIRED" as const };
    expect(detectColdWave([coldButExpired], { BLANKET: 0, JACKET: 0 }, now).active).toBe(false);
  });
});

describe("reservations", () => {
  const line: StockLine = {
    centreId: "harbor",
    item: "THERMAL_BLANKET",
    available: 12,
    held: 0,
    collected: 0,
    delivered: 0,
    version: 9,
  };
  let n = 0;
  const id = () => `res-${++n}`;
  const req = (requestId: string, quantity = 12) => ({
    requestId,
    centreId: "harbor",
    item: "THERMAL_BLANKET",
    quantity,
    volunteerId: "v",
    shelterId: "pinecrest",
  });

  test("two volunteers claim the last 12: one 201, one 409, no oversell", () => {
    const a = claimStock(line, [], req("uuid-a"), 0, id);
    if (a.kind !== "reserved") throw new Error(a.kind);
    const b = claimStock(a.line, [a.reservation], req("uuid-b"), 0, id);
    expect(a.status).toBe(201);
    expect(b).toMatchObject({ kind: "conflict", status: 409, available: 0 });
    expect(a.line.available + a.line.held).toBe(12);
  });

  test("a retried request returns the original reservation", () => {
    const a = claimStock(line, [], req("uuid-a"), 0, id);
    if (a.kind !== "reserved") throw new Error(a.kind);
    const retry = claimStock(a.line, [a.reservation], req("uuid-a"), 5, id);
    expect(retry).toMatchObject({ kind: "duplicate", status: 200 });
  });

  test("invalid quantities are rejected before touching stock", () => {
    expect(claimStock(line, [], req("x", 0), 0, id).kind).toBe("invalid");
    expect(claimStock(line, [], req("x", 1.5), 0, id).kind).toBe("invalid");
  });

  test("an expired hold is released exactly once", () => {
    const a = claimStock(line, [], req("uuid-a", 5), 0, id);
    if (a.kind !== "reserved") throw new Error(a.kind);
    const later = HOLD_MINUTES * 60_000 + 1;
    expect(expiredHolds([a.reservation], later)).toHaveLength(1);
    expect(releaseHold(a.line, a.reservation, "EXPIRED", 1000)).toBeNull(); // not expired yet
    const released = releaseHold(a.line, a.reservation, "EXPIRED", later)!;
    expect(released.line.available).toBe(12);
    expect(released.line.held).toBe(0);
    expect(releaseHold(released.line, released.reservation, "EXPIRED", later)).toBeNull();
    expect(releaseHold(released.line, released.reservation, "CANCELLED", later)).toBeNull();
  });

  test("collection and PIN handover", () => {
    const a = claimStock(line, [], req("uuid-a", 6), 0, id);
    if (a.kind !== "reserved") throw new Error(a.kind);
    expect(() => collectReservation(a.line, a.reservation, HOLD_MINUTES * 60_000)).toThrow("expired");
    const c = collectReservation(a.line, a.reservation, 60_000);
    expect(c.line).toMatchObject({ available: 6, held: 0, collected: 6 });
    expect(() => deliverReservation(c.line, c.reservation, "4821", "1111", 0)).toThrow("PIN");
    const d = deliverReservation(c.line, c.reservation, "4821", " 4821 ", 0);
    expect(d.line).toMatchObject({ collected: 0, delivered: 6 });
    expect(d.reservation.status).toBe("DELIVERED");
  });

  test("vehicle capacity", () => {
    const load = [{ item: "SLEEPING_BAG", quantity: 10, status: "COLLECTED" as const, vehicleId: "BR-03" }];
    expect(checkVehicleCapacity({ vehicleId: "BR-03", capacitySlots: 40 }, load, "THERMAL_BLANKET", 20).ok).toBe(true);
    expect(checkVehicleCapacity({ vehicleId: "BR-03", capacitySlots: 40 }, load, "THERMAL_BLANKET", 21).ok).toBe(false);
  });
});

describe("mid-route demand change", () => {
  const res = (over: Partial<Reservation>): Reservation => ({
    id: "r1",
    requestId: "q1",
    centreId: "northwind",
    item: "THERMAL_BLANKET",
    quantity: 30,
    volunteerId: "maya",
    shelterId: "pinecrest",
    vehicleId: "BR-01",
    status: "COLLECTED",
    heldAt: 0,
    expiresAt: 1,
    ...over,
  });

  test("Pinecrest 30 → 18 with 30 on the road offers 12 to the nearest shelter in need", () => {
    const plan = planDemandChange({
      shelterId: "pinecrest",
      item: "THERMAL_BLANKET",
      previousOutstanding: 30,
      newOutstanding: 18,
      allocations: [res({})],
      candidates: [
        { shelterId: "cedarvale", name: "Cedarvale", uncovered: 4, distanceKm: 3.1 },
        { shelterId: "frostbrook", name: "Frostbrook", uncovered: 20, distanceKm: 1.4 },
      ],
    });
    expect(plan.surplus).toBe(12);
    expect(plan.diversions).toEqual([
      expect.objectContaining({ toShelterId: "frostbrook", quantity: 12, vehicleId: "BR-01" }),
    ]);
    expect(plan.requiresAuthorisation).toBe(true);
    expect(plan.notifyVolunteers).toEqual(["maya"]);
  });

  test("an uncollected hold is simply reduced, no route change", () => {
    const plan = planDemandChange({
      shelterId: "pinecrest",
      item: "THERMAL_BLANKET",
      previousOutstanding: 30,
      newOutstanding: 18,
      allocations: [res({ status: "HELD" })],
      candidates: [],
    });
    expect(plan.holdAdjustments).toEqual([{ reservationId: "r1", fromQuantity: 30, toQuantity: 18 }]);
    expect(plan.requiresAuthorisation).toBe(false);
    const stock: StockLine = {
      centreId: "northwind",
      item: "THERMAL_BLANKET",
      available: 0,
      held: 30,
      collected: 0,
      delivered: 0,
      version: 1,
    };
    const reduced = reduceHold(stock, res({ status: "HELD" }), 18);
    expect(reduced.line).toMatchObject({ available: 12, held: 18 });
  });

  test("surplus with nowhere to go returns to the centre", () => {
    const plan = planDemandChange({
      shelterId: "pinecrest",
      item: "THERMAL_BLANKET",
      previousOutstanding: 30,
      newOutstanding: 18,
      allocations: [res({})],
      candidates: [{ shelterId: "cedarvale", name: "Cedarvale", uncovered: 5, distanceKm: 2 }],
    });
    expect(plan.diversions[0]!.quantity).toBe(5);
    expect(plan.returnToCentre).toEqual([{ reservationId: "r1", quantity: 7 }]);
  });
});
