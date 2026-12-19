import { describe, expect, test } from "bun:test";

import { INITIAL_DONATION_CENTRES, INITIAL_INTAKE } from "@/data/initial-village";

import { deliveryPipeline, inventoryMovement, nearestNeeds, shelterCoverage, stockByStage } from "./dashboard-data";

import type { Shelter } from "@/types/domain";
import type { NeedRecord, Reservation } from "@blanketrun/domain";

// Only the fields the selectors read.
const need = (shelterId: string, periodKey: string, required: number, existing: number) =>
  ({
    shelterId,
    periodKey,
    items: { BLANKET: { required, existing }, JACKET: { required: 0, existing: 0 } },
  }) as unknown as NeedRecord;
const shelter = (id: string) => ({ id, name: id, district: "D", occupancy: 10 }) as unknown as Shelter;
const reservation = (shelterId: string, quantity: number, status: string) =>
  ({ shelterId, itemType: "BLANKET", quantity, status }) as unknown as Reservation;

describe("dashboard data", () => {
  test("nearestNeeds keeps the earliest night per shelter", () => {
    const n = nearestNeeds({ a: need("s1", "2026-12-20", 5, 0), b: need("s1", "2026-12-19", 9, 0) });
    expect(n.s1?.periodKey).toBe("2026-12-19");
  });

  test("coverage parts never exceed the requirement", () => {
    const rows = shelterCoverage(
      [shelter("s1"), shelter("s2"), shelter("none")],
      { a: need("s1", "2026-12-19", 20, 8), b: need("s2", "2026-12-19", 10, 25) },
      [],
      "BLANKET",
    );
    expect(rows.map((r) => r.shelterId)).toEqual(["s1", "s2"]); // no need record, no row
    for (const r of rows) expect(r.onHand + r.inbound + r.stillNeeded).toBe(r.required);
    expect(rows[1]).toMatchObject({ onHand: 10, stillNeeded: 0 }); // surplus stock is capped
  });

  test("stock by stage adds up every centre's inventory", () => {
    const rows = stockByStage(INITIAL_DONATION_CENTRES);
    const total = (k: "availableQty" | "reservedQty") =>
      INITIAL_DONATION_CENTRES.flatMap((c) => c.inventory).reduce((n, i) => n + i[k], 0);
    expect(rows.reduce((n, r) => n + r.available, 0)).toBe(total("availableQty"));
    expect(rows.reduce((n, r) => n + r.held, 0)).toBe(total("reservedQty"));
    expect(stockByStage([])).toEqual([]);
  });

  test("delivery pipeline counts each status once", () => {
    const rows = deliveryPipeline(
      [reservation("s1", 5, "HELD"), reservation("s1", 5, "COLLECTED"), reservation("s1", 5, "EXPIRED")],
      [{ status: "IN_TRANSIT" }, { status: "DELIVERED" }],
    );
    expect(Object.fromEntries(rows.map((r) => [r.key, r.count]))).toEqual({ held: 1, moving: 2, done: 1, closed: 0 });
  });

  test("inventory movement plots completed days only, with session totals beside", () => {
    const m = inventoryMovement(INITIAL_INTAKE, [reservation("s1", 7, "DELIVERED")], 7);
    expect(m.labels).toHaveLength(7);
    expect(m.received).toHaveLength(7);
    expect(m.labels.at(-1)).toBe("Yesterday");
    expect(m.today.delivered).toBe(7);
  });
});
