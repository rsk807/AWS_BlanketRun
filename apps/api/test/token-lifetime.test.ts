import { describe, expect, test } from "bun:test";

import { secondsLeft } from "../src/auth/cognito";
import { NOW } from "./helpers";

describe("token lifetime", () => {
  test("seconds left are read from the token's exp claim", () => {
    const jwt = (exp: unknown) => `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;
    expect(secondsLeft(jwt(Math.floor(NOW / 1000) + 600), NOW)).toBe(600);
    expect(secondsLeft(jwt(Math.floor(NOW / 1000) - 5), NOW)).toBe(0);
    expect(secondsLeft("not-a-jwt", NOW)).toBe(900);
  });
});
