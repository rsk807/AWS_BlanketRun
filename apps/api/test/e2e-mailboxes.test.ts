import { describe, expect, test } from "bun:test";

import { E2E_TAGS, e2eAddress, parseMailboxes, redact } from "../scripts/e2e-mailboxes";

describe("e2e mailbox mapping", () => {
  const raw =
    "admin=primary@example.org, centre=one@example.org, shelter=two@example.org, vol1=primary@example.org, vol2=one@example.org, viewer=two@example.org, reject=primary@example.org";

  test("maps every tag, and each address is a +e2e plus-address of its mailbox", () => {
    const map = parseMailboxes(raw, "");
    expect(Object.keys(map).toSorted((a, b) => a.localeCompare(b))).toEqual(
      [...E2E_TAGS].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(map.centre).toBe("one@example.org");
    expect(e2eAddress(map.shelter!, "ab12cd34", "shelter")).toBe("two+e2e-ab12cd34-shelter@example.org");
    for (const tag of E2E_TAGS) expect(e2eAddress(map[tag]!, "r", tag)).toContain("+e2e-r-");
  });

  test("unlisted tags fall back to E2E_MAILBOX; with no fallback the run refuses", () => {
    expect(parseMailboxes("centre=one@example.org", "me@example.org").admin).toBe("me@example.org");
    expect(() => parseMailboxes("centre=one@example.org", "")).toThrow(/No mailbox/);
  });

  test("refuses unknown roles and addresses that already carry a plus part", () => {
    expect(() => parseMailboxes("boss=x@example.org", "me@example.org")).toThrow(/unknown/);
    expect(() => parseMailboxes("admin=me+x@example.org", "me@example.org")).toThrow(/plain mailbox/);
    expect(() => parseMailboxes("admin=not-an-email", "me@example.org")).toThrow(/plain mailbox/);
  });
});

describe("e2e log redaction", () => {
  test("never prints tokens, passwords, TOTP secrets or session cookies", () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";
    const out = redact({
      status: 200,
      body: { accessToken: "a", refreshToken: "b", secretCode: "JBSW", password: "p", note: `bearer ${jwt}` },
      cookie: "x",
      header: "__Host-br_session=abc123; Path=/",
    });
    expect(out).toContain("200");
    for (const leak of ['"a"', '"b"', "JBSW", '"p"', jwt, "abc123"]) expect(out).not.toContain(leak);
  });
});
