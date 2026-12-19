import { describe, expect, test } from "bun:test";

import { linear, niceTicks } from "./chart-scale";

describe("chart scale", () => {
  test("ticks cover the data with round steps", () => {
    expect(niceTicks(0, 108)).toEqual([0, 50, 100, 150]);
    expect(niceTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(1.3, 18.5)).toEqual([0, 5, 10, 15, 20]);
    expect(niceTicks(-3, 9)).toEqual([-5, 0, 5, 10]);
  });

  test("degenerate input still gives a usable axis", () => {
    expect(niceTicks(0, 0)).toEqual([0, 1]);
    expect(niceTicks(7, 7).at(0)).toBe(0);
    expect(niceTicks(7, 7).at(-1)).toBeGreaterThanOrEqual(7);
    expect(niceTicks(Number.NaN, 4)).toEqual([0]);
  });

  test("linear maps ends to ends", () => {
    const x = linear(0, 10, 100, 200);
    expect(x(0)).toBe(100);
    expect(x(5)).toBe(150);
    expect(linear(3, 3, 0, 10)(3)).toBe(0);
  });
});
