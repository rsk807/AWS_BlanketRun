import { describe, expect, test } from "bun:test";

import { parsePanelValue } from "./panel-state";

describe("panel state", () => {
  test("only explicit values override the default", () => {
    expect(parsePanelValue("open", false)).toBe(true);
    expect(parsePanelValue("closed", true)).toBe(false);
    expect(parsePanelValue(null, true)).toBe(true);
    expect(parsePanelValue("garbage", false)).toBe(false);
  });
});
