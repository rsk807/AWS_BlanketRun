import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { TOURS, tourForPath, type TourId } from "./tours";

describe("tours", () => {
  test("every page with a route file has a tour, and every tour's page exists", () => {
    const routes = readdirSync(join(import.meta.dir, "../routes"))
      .filter((f) => f.endsWith(".tsx") && !f.startsWith("__") && f !== "not-found.tsx")
      .map((f) => (f === "index.tsx" ? "/" : `/${f.replace(/\.tsx$/, "")}`));
    for (const path of routes) expect({ path, tour: tourForPath(path) }).toEqual({ path, tour: expect.any(String) });
    for (const tour of Object.values(TOURS)) expect(routes).toContain(tour.path);
  });

  test("ids match their keys and steps are short", () => {
    for (const [key, tour] of Object.entries(TOURS)) {
      expect(tour.id).toBe(key as TourId);
      expect(tour.steps.length).toBeGreaterThan(0);
      expect(tour.steps.length).toBeLessThanOrEqual(9);
      for (const step of tour.steps) expect(step.body.length).toBeLessThan(320);
    }
  });

  test("trailing slashes resolve to the same tour", () => {
    expect(tourForPath("/map/")).toBe("map");
    expect(tourForPath("/")).toBe("dashboard");
    expect(tourForPath("/nope")).toBeNull();
  });
});
