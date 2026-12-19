import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { VIEW_GATE_SCRIPT, parseViewPreference, serializeViewPreference, viewRedirect } from "./view-preference";

describe("view preference", () => {
  test("round-trips both views", () => {
    expect(parseViewPreference(serializeViewPreference("village"))).toBe("village");
    expect(parseViewPreference(serializeViewPreference("dashboard"))).toBe("dashboard");
  });

  test("ignores anything unexpected", () => {
    for (const raw of [
      null,
      "",
      "village",
      "{",
      "null",
      "[]",
      '{"view":"village"}',
      '{"v":2,"view":"village"}',
      '{"v":1,"view":"admin"}',
    ]) {
      expect(parseViewPreference(raw)).toBeNull();
    }
  });

  test("only a fresh load of / is redirected, and only to the village", () => {
    const village = serializeViewPreference("village");
    expect(viewRedirect("/", village)).toBe("/village");
    expect(viewRedirect("//", village)).toBe("/village");
    expect(viewRedirect("/", serializeViewPreference("dashboard"))).toBeNull();
    expect(viewRedirect("/map", village)).toBeNull();
    expect(viewRedirect("/shelters/", village)).toBeNull();
    expect(viewRedirect("/", "garbage")).toBeNull();
    expect(viewRedirect("/", null)).toBeNull();
  });

  test("the head script is self-contained and runs", () => {
    const replaced: string[] = [];
    const store: Record<string, string> = { "br-view": serializeViewPreference("village") };
    // A fresh context with only the globals the head script may use proves it is self-contained.
    const run = (pathname: string) =>
      runInNewContext(VIEW_GATE_SCRIPT, {
        location: { pathname, replace: (to: string) => replaced.push(to) },
        localStorage: { getItem: (k: string) => store[k] ?? null },
      });
    run("/");
    run("/map");
    expect(replaced).toEqual(["/village"]);
  });
});
