import { describe, expect, test } from "bun:test";

import { environmentAt, presetFor, stageLabel } from "./lighting-presets";

describe("automatic day cycle", () => {
  test("names every part of the day from the local hour", () => {
    expect(stageLabel(3)).toBe("Night");
    expect(stageLabel(7.0)).toBe("Dawn");
    expect(stageLabel(7.7)).toBe("Sunrise");
    expect(stageLabel(9)).toBe("Morning");
    expect(stageLabel(12)).toBe("Daytime");
    expect(stageLabel(15.4)).toBe("Afternoon");
    expect(stageLabel(16.8)).toBe("Sunset");
    expect(stageLabel(18.0)).toBe("Dusk");
    expect(stageLabel(22)).toBe("Night");
  });

  test("changes gradually: a minute never jumps the light", () => {
    let prev = presetFor(0);
    for (let m = 1; m <= 24 * 60; m++) {
      const next = presetFor(m / 60);
      expect(Math.abs(next.hemiIntensity - prev.hemiIntensity)).toBeLessThan(0.05);
      expect(Math.abs(next.keyIntensity - prev.keyIntensity)).toBeLessThan(0.08);
      expect(Math.abs(next.exposure - prev.exposure)).toBeLessThan(0.02);
      prev = next;
    }
  });

  test("wraps around midnight and ignores out-of-range hours", () => {
    expect(environmentAt(24)).toEqual(environmentAt(0));
    expect(environmentAt(-1)).toEqual(environmentAt(23));
  });

  test("before the first clock tick (server render) shows dusk", () => {
    expect(presetFor(null)).toEqual(presetFor(18));
  });
});
