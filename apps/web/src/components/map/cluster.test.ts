import { describe, expect, test } from "bun:test";

import { clusterPoints, shelterMarkerSize } from "./cluster";

describe("map clustering", () => {
  test("groups only nearby points and keeps every point", () => {
    const pts = [
      { x: 0, y: 0, item: "a" },
      { x: 10, y: 10, item: "b" },
      { x: 200, y: 0, item: "c" },
      { x: 205, y: 4, item: "d" },
      { x: 400, y: 400, item: "e" },
    ];
    const clusters = clusterPoints(pts, 44);
    expect(clusters.map((c) => c.items)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(clusters[0]).toMatchObject({ x: 5, y: 5 });
  });

  test("a zero radius never merges", () => {
    expect(
      clusterPoints(
        [
          { x: 1, y: 1, item: 1 },
          { x: 1, y: 1, item: 2 },
        ],
        0,
      ),
    ).toHaveLength(2);
  });

  test("bigger shelters get bigger markers, within bounds", () => {
    expect(shelterMarkerSize(0)).toBe(24);
    expect(shelterMarkerSize(60)).toBeGreaterThan(shelterMarkerSize(20));
    expect(shelterMarkerSize(10_000)).toBe(40);
  });
});
