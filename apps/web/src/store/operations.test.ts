import { beforeEach, describe, expect, test } from "bun:test";

import { INITIAL_VOLUNTEERS } from "@/data/initial-village";
import { straightLine } from "@/services/routing";

import { useVillageStore } from "./village-store";

const store = () => useVillageStore.getState();
const line = (centreId: string, itemType: string) =>
  store()
    .centres.find((c) => c.id === centreId)!
    .inventory.find((i) => i.itemType === itemType)!;

beforeEach(async () => {
  store().resetSimulation();
  await store().initOperations();
});

describe("operations store (sample mode)", () => {
  test("initialises a need per shelter from the forecast and keeps prior decisions", () => {
    expect(store().opsStatus).toBe("ready");
    const pine = store().needs["shelter-pinecrest"]!;
    expect(pine.items.BLANKET.status).toBe("EDITED");
    expect(pine.items.BLANKET.approved).toBe(30);
    expect(pine.items.BLANKET.deliveredAgainstApproval).toBe(12);
    // Required is occupancy × per-person target for tonight's band.
    const shelter = store().shelters.find((s) => s.id === "shelter-pinecrest")!;
    expect(pine.items.BLANKET.required).toBe(shelter.occupancy * (pine.band === "mild" ? 1 : 2));
    expect(pine.items.BLANKET.suggested).toBe(Math.max(0, pine.items.BLANKET.required - shelter.stock.BLANKET));
  });

  test("claim: 201, duplicate 200 with the same request id, 409 when short; held is not available", () => {
    const before = line("centre-harbor", "THERMAL_BLANKET");
    const req = {
      requestId: "req-test-1",
      centreId: "centre-harbor",
      item: "THERMAL_BLANKET",
      quantity: 5,
      volunteerId: INITIAL_VOLUNTEERS[0]!.id,
      shelterId: "shelter-frostbrook",
      vehicleId: "BR-02",
    };
    expect(store().claimStock(req).status).toBe(201);
    expect(store().claimStock(req).status).toBe(200);
    const after = line("centre-harbor", "THERMAL_BLANKET");
    expect(after.availableQty).toBe(before.availableQty - 5);
    expect(after.reservedQty).toBe(before.reservedQty + 5);
    const tooMany = store().claimStock({ ...req, requestId: "req-test-2", quantity: after.availableQty + 1 });
    expect(tooMany.status).toBe(409);
    expect(line("centre-harbor", "THERMAL_BLANKET").availableQty).toBe(after.availableQty);
  });

  test("claim beyond the van's free slots is refused and writes nothing", () => {
    const before = line("centre-northwind", "THERMAL_BLANKET");
    const r = store().claimStock({
      requestId: "req-cap",
      centreId: "centre-northwind",
      item: "THERMAL_BLANKET",
      quantity: 30,
      volunteerId: INITIAL_VOLUNTEERS[0]!.id,
      shelterId: "shelter-pinecrest",
      vehicleId: "BR-03",
    });
    expect(r.status).toBe(400);
    expect(line("centre-northwind", "THERMAL_BLANKET")).toEqual(before);
  });

  test("hold expiry releases stock exactly once", () => {
    const coats = line("centre-northwind", "WINTER_COAT");
    const hold = store().reservations.find((r) => r.id === "res-lapsing-coats")!;
    useVillageStore.setState({
      reservations: store().reservations.map((r) => (r.id === hold.id ? { ...r, expiresAt: Date.now() - 1 } : r)),
    });
    store().sweepHolds();
    store().sweepHolds();
    const after = line("centre-northwind", "WINTER_COAT");
    expect(after.availableQty).toBe(coats.availableQty + hold.quantity);
    expect(after.reservedQty).toBe(coats.reservedQty - hold.quantity);
    expect(store().reservations.find((r) => r.id === hold.id)!.status).toBe("RELEASED");
  });

  test("handover requires the shelter PIN", () => {
    const loaded = store().reservations.find((r) => r.status === "COLLECTED" && r.shelterId === "shelter-pinecrest")!;
    expect(store().deliver(loaded.id, "0000").ok).toBe(false);
    const stock = store().shelters.find((s) => s.id === "shelter-pinecrest")!.stock.BLANKET;
    expect(store().deliver(loaded.id, "4821").ok).toBe(true);
    expect(store().shelters.find((s) => s.id === "shelter-pinecrest")!.stock.BLANKET).toBe(stock + loaded.quantity);
  });

  test("mid-route demand drop is proposed, not applied, until confirmed", () => {
    const pine = "shelter-pinecrest";
    const loaded = store().reservations.filter(
      (r) => r.shelterId === pine && r.item === "THERMAL_BLANKET" && (r.status === "COLLECTED" || r.status === "HELD"),
    );
    const allocated = loaded.reduce((n, r) => n + r.quantity, 0);
    const change = store().proposeDemandChange(pine, "BLANKET", 12)!;
    // 12 approved, 12 already delivered: nothing more is needed, so the whole load is surplus.
    expect(change.status).toBe("PROPOSED");
    expect(change.plan.surplus).toBe(allocated);
    expect(change.plan.requiresAuthorisation).toBe(true);
    // Proposal alone changes nothing.
    expect(store().needs[pine]!.items.BLANKET.approved).toBe(30);
    const r = store().confirmRouteChange(change.id);
    expect(r.ok).toBe(true);
    expect(store().needs[pine]!.items.BLANKET.approved).toBe(12);
    expect(store().notices.some((n) => n.kind === "DIVERSION" || n.kind === "RETURN")).toBe(true);
    // Units are conserved: nothing still allocated to Pinecrest for blankets.
    const still = store().reservations.filter(
      (r) => r.shelterId === pine && r.item === "THERMAL_BLANKET" && (r.status === "COLLECTED" || r.status === "HELD"),
    );
    expect(still.reduce((n, x) => n + x.quantity, 0)).toBe(0);
  });

  test("a decision survives a forecast/count recalculation", () => {
    store().decideNeed("shelter-cedarvale", "JACKET", { kind: "edit", quantity: 7 });
    store().updateShelterCounts("shelter-cedarvale", 50, { BLANKET: 10, JACKET: 3 });
    const need = store().needs["shelter-cedarvale"]!;
    expect(need.items.JACKET.approved).toBe(7);
    expect(need.occupancy).toBe(50);
  });

  test("no fabricated locations: volunteers carry no coordinates", () => {
    for (const v of store().volunteers) expect("geo" in v).toBe(false);
  });

  test("straight-line fallback is labelled and has no duration", () => {
    const r = straightLine({ lat: 28.6, lng: 77.2 }, { lat: 28.65, lng: 77.25 }, "Road routing unavailable.");
    expect(r.kind).toBe("straight-line");
    expect(r.durationMin).toBeNull();
    expect(r.distanceKm).toBeGreaterThan(0);
  });
});
