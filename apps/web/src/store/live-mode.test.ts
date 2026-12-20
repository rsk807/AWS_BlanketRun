import { afterEach, describe, expect, test } from "bun:test";

import { buildSnapshot } from "@/lib/live-entities";

import { sampleDataPolicy, useVillageStore } from "./village-store";

const store = () => useVillageStore.getState();
const snap = (occupancy = 30) =>
  buildSnapshot(
    [
      {
        centreId: "c-live",
        name: "Ring Road Depot",
        latitude: null,
        longitude: null,
        active: true,
        stock: [{ item: "THERMAL_BLANKET", available: 10, held: 0, collected: 0, delivered: 0, version: 1 }],
      },
    ],
    [
      {
        shelterId: "s-live",
        name: "Old Fort Shelter",
        latitude: null,
        longitude: null,
        occupancy,
        stock: { BLANKET: 3, JACKET: 1 },
        lastVerifiedAt: null,
        version: 1,
      },
    ],
  );

afterEach(() => store().leaveLiveMode());

describe("live mode", () => {
  test("replaces every sample entity and stops sample activity", () => {
    store().enterLiveMode();
    expect(store().dataMode).toBe("live");
    expect(store().centres).toEqual([]);
    expect(store().volunteers).toEqual([]);
    expect(store().deliveries).toEqual([]);
    expect(store().events).toEqual([]);
    store().applyLiveSnapshot(snap());
    expect(store().centres.map((c) => c.id)).toEqual(["c-live"]);
    expect(store().shelters.map((s) => s.id)).toEqual(["s-live"]);
    expect(store().liveSync?.state).toBe("ready");
  });

  test("a refresh with the same data changes nothing; an update changes only that entity", () => {
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    const { centres, shelters } = store();
    store().applyLiveSnapshot(snap());
    expect(store().centres).toBe(centres);
    expect(store().shelters).toBe(shelters);
    store().applyLiveSnapshot(snap(44));
    expect(store().centres).toBe(centres);
    expect(store().shelters[0].occupancy).toBe(44);
    expect(store().shelters).toHaveLength(1);
  });

  test("in-browser writes are refused, so nothing looks saved that wasn't", () => {
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    expect(store().addDonation("c-live", "THERMAL_BLANKET", 5, "Test").ok).toBe(false);
    expect(store().updateShelterCounts("s-live", 10, { BLANKET: 1, JACKET: 1 }).ok).toBe(false);
    expect(
      store().claimStock({
        requestId: "r1",
        volunteerId: "v",
        centreId: "c-live",
        item: "BLANKET",
        quantity: 1,
        shelterId: "s-live",
      } as never).kind,
    ).toBe("invalid");
    expect(store().centres[0].inventory[0].availableQty).toBe(10);
  });

  test("a failed refresh keeps what is shown and marks it stale", () => {
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    store().setLiveSyncError("offline");
    expect(store().liveSync?.state).toBe("error");
    expect(store().shelters).toHaveLength(1);
  });

  test("a removed record clears a selection that pointed at it", () => {
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    store().selectEntity({ kind: "shelter", id: "s-live" }, { focus: false });
    store().applyLiveSnapshot({ ...snap(), shelters: [] });
    expect(store().selectedEntity).toBeNull();
  });

  test("signing out returns to the sample dataset", () => {
    store().enterLiveMode();
    store().leaveLiveMode();
    expect(store().dataMode).toBe("sample");
    expect(store().centres.length).toBeGreaterThan(0);
    expect(store().volunteers.length).toBeGreaterThan(0);
  });
});

describe("production build: public demonstration when signed out", () => {
  afterEach(() => {
    sampleDataPolicy.allowed = true;
  });

  test("a confirmed sign-out replaces every live record with the labelled demonstration", () => {
    sampleDataPolicy.allowed = false;
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    expect(store().shelters.map((s) => s.id)).toEqual(["s-live"]);
    store().leaveLiveMode();
    expect(store().dataMode).toBe("sample");
    const ids = [...store().shelters, ...store().centres].map((x) => x.id);
    expect(ids).not.toContain("s-live");
    expect(ids).not.toContain("c-live");
    expect(store().reservations).toEqual([]);
    expect(store().needs).toEqual({});
    expect(store().shelters.length).toBeGreaterThan(0);
  });

  test("an API error keeps the live screen; it never shows the demonstration", () => {
    sampleDataPolicy.allowed = false;
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    store().setLiveSyncError("Couldn't refresh.");
    expect(store().dataMode).toBe("live");
    expect(store().liveSync?.state).toBe("error");
    expect(store().shelters.map((s) => s.id)).toEqual(["s-live"]);
  });

  test("live data can't be reset to the scenario; the demonstration can", () => {
    sampleDataPolicy.allowed = false;
    store().enterLiveMode();
    store().applyLiveSnapshot(snap());
    store().resetSimulation();
    expect(store().shelters.map((s) => s.id)).toEqual(["s-live"]);
    store().leaveLiveMode();
    const before = store().simNonce;
    store().resetSimulation();
    expect(store().simNonce).toBe(before + 1);
  });

  test("signing in from the demonstration drops it before live data arrives", () => {
    sampleDataPolicy.allowed = false;
    store().enterLiveMode();
    store().leaveLiveMode();
    expect(store().dataMode).toBe("sample");
    store().enterLiveMode();
    expect(store().dataMode).toBe("live");
    expect(store().liveSync?.state).toBe("loading");
    expect(store().shelters).toEqual([]);
    expect(store().centres).toEqual([]);
    store().applyLiveSnapshot(snap(12));
    expect(store().shelters[0]?.occupancy).toBe(12);
  });
});
