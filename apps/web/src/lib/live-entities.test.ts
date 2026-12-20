import { describe, expect, test } from "bun:test";

import { assignPlots, buildSnapshot, PLOT_COUNT, reconcile, type ApiCentre, type ApiShelter } from "./live-entities";

const centre = (id: string, extra: Partial<ApiCentre> = {}): ApiCentre => ({
  centreId: id,
  name: `Centre ${id}`,
  latitude: 28.6,
  longitude: 77.2,
  active: true,
  stock: [{ item: "THERMAL_BLANKET", available: 40, held: 5, collected: 2, delivered: 9, version: 3 }],
  ...extra,
});
const shelter = (id: string, extra: Partial<ApiShelter> = {}): ApiShelter => ({
  shelterId: id,
  name: `Shelter ${id}`,
  latitude: null,
  longitude: null,
  occupancy: 31,
  stock: { BLANKET: 12, JACKET: 4 },
  lastVerifiedAt: "2026-12-19T10:00:00.000Z",
  version: 1,
  ...extra,
});

describe("village plots", () => {
  test("the same records always land on the same plots", () => {
    const a = buildSnapshot([centre("c-9"), centre("c-2")], [shelter("s-1"), shelter("s-7")]);
    const b = buildSnapshot([centre("c-2"), centre("c-9")], [shelter("s-7"), shelter("s-1")]);
    const pos = (s: typeof a) => [...s.centres, ...s.shelters].map((e) => `${e.id}@${e.coordinates.join(",")}`).sort();
    expect(pos(a)).toEqual(pos(b));
  });

  test("an entity keeps its remembered plot when others are added", () => {
    const first = buildSnapshot([centre("c-1")], [shelter("s-1")]);
    const before = first.shelters[0].coordinates;
    const more = buildSnapshot(
      [centre("c-1"), centre("a-0"), centre("b-0")],
      [shelter("s-1"), shelter("a-1"), shelter("a-2"), shelter("a-3")],
      first.memory,
    );
    expect(more.shelters.find((s) => s.id === "s-1")!.coordinates).toEqual(before);
  });

  test("no two entities share a plot, and overflow is listed instead of drawn", () => {
    // Two centres (depot plots are for centres only) and the rest shelters.
    const many = Array.from({ length: PLOT_COUNT + 3 }, (_, i) => ({
      id: `e-${i}`,
      kind: i < 2 ? ("centre" as const) : ("shelter" as const),
    }));
    const { placed, unplaced } = assignPlots(many);
    const used = [...placed.values()].map((p) => p.id);
    expect(new Set(used).size).toBe(used.length);
    expect(placed.size).toBe(PLOT_COUNT);
    expect(unplaced).toHaveLength(3);
  });

  test("a repeated id in a response draws one building", () => {
    const snap = buildSnapshot([centre("c-1"), centre("c-1", { name: "Renamed" })], []);
    expect(snap.centres).toHaveLength(1);
    expect(snap.centres[0].name).toBe("Renamed");
  });
});

describe("mapping API records", () => {
  test("inactive centres are left out; stock maps to inventory lines", () => {
    const snap = buildSnapshot([centre("c-1"), centre("c-2", { active: false })], []);
    expect(snap.centres.map((c) => c.id)).toEqual(["c-1"]);
    expect(snap.centres[0].inventory[0]).toMatchObject({
      itemType: "THERMAL_BLANKET",
      availableQty: 40,
      reservedQty: 5,
      collectedQty: 2,
      deliveredQty: 9,
    });
  });

  test("stock lines as the API sends them (item types) all reach the inventory", () => {
    // GET /v1/centres returns CENTRE#…/ITEM#<item type>. Before this fix every
    // line was dropped, so live centres showed no stock and volunteers saw
    // "Item (0 available)" with an empty list.
    const line = (item: string, available: number) => ({
      item,
      available,
      held: 0,
      collected: 0,
      delivered: 0,
      version: 1,
    });
    const c = buildSnapshot(
      [
        centre("c-1", {
          stock: [line("THERMAL_BLANKET", 15), line("WINTER_COAT", 4), line("SLEEPING_BAG", 2), line("TORCH", 9)],
        }),
      ],
      [],
    ).centres[0];
    expect(c.inventory.map((i) => [i.itemType, i.availableQty])).toEqual([
      ["THERMAL_BLANKET", 15],
      ["WINTER_COAT", 4],
      ["SLEEPING_BAG", 2],
    ]);
    expect(c.status).toBe("ONLINE");
  });

  test("a supply name (BLANKET) is still understood", () => {
    const c = buildSnapshot(
      [centre("c-1", { stock: [{ item: "BLANKET", available: 3, held: 0, collected: 0, delivered: 0, version: 1 }] })],
      [],
    ).centres[0];
    expect(c.inventory[0]).toMatchObject({ itemType: "THERMAL_BLANKET", availableQty: 3 });
  });

  test("shelters never get an invented capacity or need", () => {
    const s = buildSnapshot([], [shelter("s-1")]).shelters[0];
    expect(s.capacity).toBeNull();
    expect(s.demands).toEqual([]);
    expect(s.demandSignal).toBeUndefined();
    expect(s.geo).toBeNull();
  });

  test("a current forecast becomes the urgency signal; a missing one does not", () => {
    const ok = buildSnapshot(
      [],
      [shelter("s-1", { forecast: { minTemperatureC: -6.5, urgency: "HIGH", status: "OK" } })],
    ).shelters[0];
    expect(ok.demandSignal).toMatchObject({ urgency: "HIGH", nightMinC: -6.5 });
    expect(ok.demandSignal?.uncovered).toBeUndefined();
    const none = buildSnapshot(
      [],
      [shelter("s-1", { forecast: { minTemperatureC: null, urgency: null, status: "NO_FORECAST" } })],
    ).shelters[0];
    expect(none.demandSignal).toBeUndefined();
  });
});

describe("reconcile", () => {
  test("unchanged entities keep their objects; a changed one is replaced", () => {
    const a = buildSnapshot([centre("c-1")], [shelter("s-1"), shelter("s-2")]);
    const b = buildSnapshot([centre("c-1")], [shelter("s-1"), shelter("s-2", { occupancy: 40 })], a.memory);
    const next = reconcile(a.shelters, b.shelters);
    expect(next[0]).toBe(a.shelters[0]);
    expect(next[1]).not.toBe(a.shelters[1]);
    expect(reconcile(a.centres, b.centres)).toBe(a.centres);
  });
});
