import { describe, expect, test } from "bun:test";

import { checkAuthConfig } from "./auth-config-check";

const API = "https://api.blanket-run.antiroot.tech";

describe("build configuration check", () => {
  test("a preview build (neither variable) and a full production build pass", () => {
    expect(checkAuthConfig({})).toBeNull();
    expect(checkAuthConfig({ VITE_AUTH_MODE: "cognito", VITE_API_BASE_URL: API })).toBeNull();
    expect(
      checkAuthConfig({ VITE_AUTH_MODE: "cognito", VITE_API_BASE_URL: API, BLANKETRUN_REQUIRE_LIVE: "1" }),
    ).toBeNull();
  });

  test("half-configured or malformed builds are refused", () => {
    expect(checkAuthConfig({ VITE_AUTH_MODE: "cognito" })).toContain("VITE_API_BASE_URL");
    expect(checkAuthConfig({ VITE_AUTH_MODE: "cognito", VITE_API_BASE_URL: `${API}/v1` })).toContain("no path");
    expect(checkAuthConfig({ VITE_AUTH_MODE: "cognito", VITE_API_BASE_URL: "http://api.example" })).toContain("https");
    expect(checkAuthConfig({ VITE_API_BASE_URL: API })).toContain("VITE_AUTH_MODE");
    expect(checkAuthConfig({ VITE_AUTH_MODE: "Cognito" })).toContain("must be");
  });

  test("a build that must be live refuses the preview", () => {
    expect(checkAuthConfig({ BLANKETRUN_REQUIRE_LIVE: "1" })).toContain("must set");
  });
});
