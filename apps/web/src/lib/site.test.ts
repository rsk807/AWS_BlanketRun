import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { NOT_FOUND_GATE_SCRIPT, PRERENDERED_PATHS, normalizePath, notFoundRedirect } from "./site";

/** Route files map to paths: index.tsx → "/", map.tsx → "/map" (this app has no nested routes). */
function routePaths(): string[] {
  return readdirSync(new URL("../routes", import.meta.url))
    .filter((f) => f.endsWith(".tsx") && !f.startsWith("__"))
    .map((f) => (f === "index.tsx" ? "/" : `/${f.replace(/\.tsx$/, "")}`))
    .toSorted();
}

describe("site paths", () => {
  test("every route is listed as prerendered, so the not-found gate never hides a real page", () => {
    const listed: string[] = [...PRERENDERED_PATHS].toSorted();
    expect(listed).toEqual(routePaths());
  });

  test("unknown paths go to /not-found; known ones, with or without a trailing slash, stay", () => {
    const go = (p: string) => notFoundRedirect(p, PRERENDERED_PATHS);
    expect(go("/")).toBeNull();
    expect(go("/map/")).toBeNull();
    expect(go("/not-found")).toBeNull();
    expect(go("/operations")).toBe("/not-found");
    expect(go("/shelters/unknown")).toBe("/not-found");
  });

  test("the inline script embeds that function and the route list", () => {
    expect(NOT_FOUND_GATE_SCRIPT).toContain(JSON.stringify(PRERENDERED_PATHS));
    expect(NOT_FOUND_GATE_SCRIPT).toContain("location.replace(to)");
  });

  test("trailing slashes compare equal", () => {
    expect(normalizePath("/map/")).toBe("/map");
    expect(normalizePath("/")).toBe("/");
  });
});
