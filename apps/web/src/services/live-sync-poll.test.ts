import { describe, expect, test } from "bun:test";

import { nextPollDelay, POLL_LIVE_MS, POLL_MS } from "./live-sync";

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
