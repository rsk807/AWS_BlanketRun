/**
 * Refuses a half-configured build. Sign-in needs both variables, and a build
 * that sets only one would quietly ship the sample-data preview instead.
 * BLANKETRUN_REQUIRE_LIVE=1 (always set by the deploy workflow, which
 * publishes only production builds) also refuses a build with neither.
 */
export function checkAuthConfig(env: Record<string, string | undefined>): string | null {
  const mode = env.VITE_AUTH_MODE ?? "";
  const url = env.VITE_API_BASE_URL ?? "";
  if (mode !== "" && mode !== "cognito") return `VITE_AUTH_MODE must be "cognito" or empty, not "${mode}".`;
  if (mode === "cognito" && !/^https:\/\/[^/]+$/.test(url))
    return "VITE_AUTH_MODE=cognito needs VITE_API_BASE_URL set to an https origin with no path.";
  if (mode === "" && url !== "") return "VITE_API_BASE_URL is set but VITE_AUTH_MODE isn't, so sign-in would stay off.";
  if (env.BLANKETRUN_REQUIRE_LIVE === "1" && mode !== "cognito")
    return "BLANKETRUN_REQUIRE_LIVE=1: this build must set VITE_AUTH_MODE=cognito and VITE_API_BASE_URL.";
  return null;
}
