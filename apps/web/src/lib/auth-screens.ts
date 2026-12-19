/** Every screen of the sign-in flow on /login. */
export type Screen =
  | "signin"
  | "create"
  | "request"
  | "forgot"
  | "reset"
  | "invite"
  | "new-password"
  | "mfa"
  | "mfa-setup"
  | "pending"
  | "suspended"
  | "expired"
  | "denied";

export type ForcedState = "none" | "loading" | "error";

/**
 * Screens a link may open directly: `?reason=expired|denied` (where the app
 * redirects) and `?screen=create|request` (the account links in the app).
 */
export function screenFromSearch(search: string): Screen | null {
  const params = new URLSearchParams(search);
  const reason = params.get("reason");
  if (reason === "expired") return "expired";
  if (reason === "denied") return "denied";
  const screen = params.get("screen");
  return screen === "create" || screen === "request" ? screen : null;
}

/**
 * Where to go after signing in: `?next=` when it is a path inside this app,
 * otherwise the dashboard. Rejects other origins and protocol-relative URLs.
 */
export function safeNext(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  return /^\/[\w\-/?=&.#]*$/.test(next) && !next.startsWith("/login") ? next : "/";
}
