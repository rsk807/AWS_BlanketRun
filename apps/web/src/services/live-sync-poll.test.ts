import { describe, expect, test } from "bun:test";

import { EVENT_READ_FLOOR_MS, eventReadDelay, nextPollDelay, POLL_LIVE_MS, POLL_MS } from "./live-sync";

describe("how often the browser re-reads", () => {
  test("every 5 minutes while push updates are live, every minute otherwise", () => {
    expect(nextPollDelay("live", 0)).toBe(POLL_LIVE_MS);
    for (const s of ["connecting", "offline", "unavailable", undefined]) expect(nextPollDelay(s, 0)).toBe(POLL_MS);
  });

  test("failed reads back off to at most 5 minutes", () => {
    expect([1, 2, 3, 4, 10].map((n) => nextPollDelay("offline", n))).toEqual([
      120_000, 240_000, 300_000, 300_000, 300_000,
    ]);
    expect(nextPollDelay("live", 2)).toBe(POLL_LIVE_MS);
  });
});

describe("re-reads caused by push updates", () => {
  test("a tab re-reads at most once per 15 seconds, however many pushes arrive", () => {
    const now = 1_000_000;
    expect(eventReadDelay(now, now - 60_000, 0)).toBe(400); // idle for a while: just the debounce
    expect(eventReadDelay(now, now - 5_000, 0)).toBe(EVENT_READ_FLOOR_MS - 5_000);
    expect(eventReadDelay(now, now, 0)).toBe(EVENT_READ_FLOOR_MS);
  });

  test("jitter spreads tabs over up to 4 more seconds", () => {
    expect(eventReadDelay(0, -60_000, 1)).toBe(4_400);
    expect(eventReadDelay(0, -60_000, 0.5)).toBe(2_400);
  });
});
