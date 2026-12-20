/**
 * The browser side of the auth service (apps/api/src/auth).
 *
 * - The access token lives in this module's memory only: never in
 *   localStorage, sessionStorage or a readable cookie. A reload restores the
 *   session through POST /auth/refresh, which uses the HttpOnly session cookie.
 * - Refresh is single-flight: concurrent callers share one request.
 * - Every auth call is POST + JSON + `X-BR-CSRF: 1` with credentials, which
 *   the auth service requires.
 */
import type { AuthUser } from "./auth-adapter";

export interface SignedIn {
  kind: "signed-in";
  user: AuthUser;
  accessToken: string;
  expiresAt: number;
}

export type AuthServiceReply =
  | SignedIn
  | { kind: "challenge"; challenge: string; session: string; secretCode?: string }
  | { kind: "code-sent" | "password-reset" | "request-received" }
  | { kind: "error"; code: string; message: string };

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let current: SignedIn | null = null;
let inflight: Promise<SignedIn | null> | null = null;
const listeners = new Set<(user: AuthUser | null) => void>();

/** Refresh this long before the access token expires. */
const EARLY_MS = 60_000;

export function apiBaseUrl(): string | null {
  const v = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return v && /^https:\/\/[^/]+$/.test(v) ? v : null;
}

function setCurrent(next: SignedIn | null) {
  current = next;
  for (const l of listeners) l(next?.user ?? null);
}

export function onUserChange(listener: (user: AuthUser | null) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const currentUser = () => current?.user ?? null;

/** POST to the auth service. Network failures become a generic error reply. */
export async function authPost(path: string, body: Record<string, unknown> = {}): Promise<AuthServiceReply> {
  const base = apiBaseUrl();
  if (!base) return { kind: "error", code: "NOT_CONFIGURED", message: "Sign-in isn't available in this build." };
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", "x-br-csrf": "1" },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "error", code: "NETWORK", message: "Can't reach Blanket Run. Check your connection and try again." };
  }
  if (res.status === 204) return { kind: "code-sent" };
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // fall through
  }
  if (data && typeof data === "object" && "kind" in data) {
    const reply = data as AuthServiceReply;
    if (reply.kind === "signed-in") setCurrent(reply);
    return reply;
  }
  return { kind: "error", code: "UNAVAILABLE", message: "Sign-in is unavailable right now. Try again shortly." };
}

/** Restores or renews the session. Resolves to null when signed out. */
export function refreshSession(): Promise<SignedIn | null> {
  inflight ??= authPost("/auth/refresh")
    .then((reply) => {
      if (reply.kind === "signed-in") return reply;
      setCurrent(null);
      return null;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function signOutSession() {
  await authPost("/auth/logout");
  setCurrent(null);
}

async function accessToken(): Promise<string | null> {
  if (current && current.expiresAt - EARLY_MS > Date.now()) return current.accessToken;
  return (await refreshSession())?.accessToken ?? null;
}

/** The current access token, renewed if close to expiry; null when signed out. Never stored. */
export const currentAccessToken = () => accessToken();

/**
 * Calls the data API with the in-memory bearer token. On 401 it refreshes
 * once and retries; a second 401 means signed out.
 */
export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const base = apiBaseUrl();
  if (!base) throw new ApiError(0, "The API isn't configured in this build.");
  const send = async (token: string) =>
    fetch(`${base}${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  let token = await accessToken();
  if (!token) throw new ApiError(401, "Your session has expired. Sign in again.");
  let res = await send(token);
  if (res.status === 401) {
    token = (await refreshSession())?.accessToken ?? null;
    if (!token) throw new ApiError(401, "Your session has expired. Sign in again.");
    res = await send(token);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : "Something went wrong. Try again.";
    if (res.status === 401) setCurrent(null);
    throw new ApiError(res.status, message);
  }
  return data as T;
}

/** Test hook: forget the in-memory session. */
export function resetSessionForTests() {
  current = null;
  inflight = null;
  listeners.clear();
}
