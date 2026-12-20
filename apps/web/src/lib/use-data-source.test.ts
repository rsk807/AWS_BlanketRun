import { describe, expect, test } from "bun:test";

import { describeDataSource, staleAfterMs } from "./use-data-source";

import type { LiveSyncState } from "@/store/village-store";

const T = Date.UTC(2026, 11, 20, 12, 0, 0);
const ready = (over: Partial<LiveSyncState> = {}): LiveSyncState => ({
  state: "ready",
  updatedAt: T,
  message: null,
  unplaced: [],
  partial: [],
  realtime: "live",
  ...over,
});

describe("data status on screen", () => {
  test("fresh data with push updates connected reads as live", () => {
    const s = describeDataSource("live", ready(), T + 60_000);
    expect(s.label).toBe("Live data");
    expect(s.detail).not.toContain("paused");
  });

  test("data older than two missed refreshes is called stale, not live", () => {
    expect(staleAfterMs("live")).toBe(11 * 60_000);
    expect(staleAfterMs("offline")).toBe(3 * 60_000);
    expect(describeDataSource("live", ready(), T + 10 * 60_000).label).toBe("Live data");
    expect(describeDataSource("live", ready(), T + 12 * 60_000)).toMatchObject({
      label: "Live data · stale",
      stale: true,
    });
    expect(describeDataSource("live", ready(), T + 60_000).stale).toBeFalsy();
    // Without push the reads are every minute, so staleness shows sooner.
    expect(describeDataSource("live", ready({ realtime: "offline" }), T + 4 * 60_000).label).toBe("Live data · stale");
  });

  test("sections that failed to refresh are named, not hidden", () => {
    const msg = "Couldn't refresh shelters. Showing the last values.";
    const s = describeDataSource("live", ready({ partial: ["shelters"], message: msg }), T + 1000);
    expect(s.label).toBe("Live data · partly stale");
    expect(s.short).toContain("some sections older");
    expect(s.detail).toBe(msg);
  });

  test("paused push updates are explained while the minute poll carries on", () => {
    const s = describeDataSource("live", ready({ realtime: "unavailable" }), T + 1000);
    expect(s.label).toBe("Live data");
    expect(s.detail).toContain("Instant updates are paused");
  });

  test("signed-out, connecting and failed states are unchanged", () => {
    expect(describeDataSource("live", ready({ state: "signed-out", updatedAt: null }), T).label).toBe("Signed out");
    expect(describeDataSource("live", ready({ state: "loading", updatedAt: null }), T).label).toBe("Connecting");
    expect(describeDataSource("live", ready({ state: "error", message: "x" }), T).detail).toBe("x");
    expect(describeDataSource("sample", null, T).kind).toBe("sample");
  });
});
