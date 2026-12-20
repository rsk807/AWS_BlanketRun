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

/**
 * Why there is no session: "network" when the last renewal couldn't reach the
 * auth service (the user may well still be signed in), "signed-out" otherwise.
 * The public demonstration is shown only for "signed-out", so a connection
 * problem never swaps an operator's live screen for illustrative data.
 */
let noSessionReason: "signed-out" | "network" = "signed-out";
export const sessionUnreachable = () => current === null && noSessionReason === "network";

function setCurrent(next: SignedIn | null, reason: "signed-out" | "network" = "signed-out") {
  noSessionReason = reason;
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
      const unreachable = reply.kind === "error" && (reply.code === "NETWORK" || reply.code === "UNAVAILABLE");
      setCurrent(null, unreachable ? "network" : "signed-out");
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
/**
 * At most this many API calls in flight per tab. One dashboard read fans out
 * to two calls per shelter, one per centre and eight lists; sent all at once
 * they exceeded the account's Lambda concurrency (10, shared by every
 * function) and some came back 503 "throttled" for a single signed-in user.
 * At 4, a push update re-read by three or four open tabs at once still
 * reached 10 (live, 2026-12-20); 2 keeps that under the limit while the
 * quota increase is pending, for about half a second more per full read.
 */
export const MAX_IN_FLIGHT = 2;
let inFlight = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight += 1;
  try {
    return await work();
  } finally {
    inFlight -= 1;
    waiting.shift()?.();
  }
}

/** Throttled reads (503/429) are retried twice with backoff; writes never are, so nothing is applied twice. */
export function retryDelayMs(method: string, status: number, attempt: number, jitter = Math.random()): number | null {
  if (method !== "GET" || (status !== 503 && status !== 429) || attempt >= 2) return null;
  return Math.round((attempt === 0 ? 400 : 1200) * (0.75 + jitter / 2));
}

export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const base = apiBaseUrl();
  if (!base) throw new ApiError(0, "The API isn't configured in this build.");
  const method = init.method ?? "GET";
  const once = async (token: string) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const send = (token: string) =>
    slot(async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await once(token);
        const wait = retryDelayMs(method, res.status, attempt);
        if (wait === null) return res;
        await new Promise((r) => setTimeout(r, wait));
      }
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
  inFlight = 0;
  waiting.length = 0;
  current = null;
  inflight = null;
  noSessionReason = "signed-out";
  listeners.clear();
}
