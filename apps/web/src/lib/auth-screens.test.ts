import { describe, expect, test } from "bun:test";

import { safeNext, screenFromSearch } from "./auth-screens";

describe("sign-in links", () => {
  test("opens the right screen from a link", () => {
    expect(screenFromSearch("?reason=expired")).toBe("expired");
    expect(screenFromSearch("?reason=denied")).toBe("denied");
    expect(screenFromSearch("?screen=create")).toBe("create");
    expect(screenFromSearch("?screen=request")).toBe("request");
    expect(screenFromSearch("?screen=mfa")).toBeNull();
    expect(screenFromSearch("")).toBeNull();
  });

  test("returns only to pages inside the app", () => {
    expect(safeNext("?next=/village")).toBe("/village");
    expect(safeNext("?next=/map")).toBe("/map");
    expect(safeNext("")).toBe("/");
    expect(safeNext("?next=https://evil.example")).toBe("/");
    expect(safeNext("?next=//evil.example")).toBe("/");
    expect(safeNext("?next=/\\evil.example")).toBe("/");
    expect(safeNext("?next=/login")).toBe("/");
    expect(safeNext("?next=javascript:alert(1)")).toBe("/");
  });
});
