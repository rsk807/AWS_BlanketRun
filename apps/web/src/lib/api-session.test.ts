import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  apiFetch,
  ApiError,
  authPost,
  currentUser,
  refreshSession,
  resetSessionForTests,
  sessionUnreachable,
} from "./api-session";
import { toAuthResult } from "./cognito-auth-adapter";

const BASE = "https://api.example.org";
const user = { sub: "u1", email: "v@example.org", role: "VOLUNTEER", status: "ACTIVE", shelterIds: [], centreIds: [] };
const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit }[] = [];

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = input;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  calls = [];
  resetSessionForTests();
  process.env.VITE_API_BASE_URL = BASE;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.VITE_API_BASE_URL;
});

describe("auth service calls", () => {
  test("are POST + JSON + CSRF header, with credentials", async () => {
    mockFetch(() => json(200, { kind: "code-sent" }));
    await authPost("/auth/forgot", { email: "v@example.org" });
    const { url, init } = calls[0]!;
    expect(url).toBe(`${BASE}/auth/forgot`);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers).toMatchObject({ "content-type": "application/json", "x-br-csrf": "1" });
  });

  test("tokens never touch web storage", async () => {
    mockFetch(() =>
      json(200, { kind: "signed-in", user, accessToken: "secret-at", expiresAt: Date.now() + 3_600_000 }),
    );
    await authPost("/auth/login", { email: "v@example.org", password: "x" });
    expect(currentUser()?.sub).toBe("u1");
    if (typeof localStorage !== "undefined") {
      const stored = Array.from(
        { length: localStorage.length },
        (_, i) => localStorage.getItem(localStorage.key(i) ?? "") ?? "",
      );
      expect(stored.join("")).not.toContain("secret-at");
    }
  });

  test("without an API URL nothing is sent", async () => {
    delete process.env.VITE_API_BASE_URL;
    mockFetch(() => json(200, {}));
    const r = await authPost("/auth/login", {});
    expect(r.kind).toBe("error");
    expect(calls).toHaveLength(0);
  });

  test("a network failure becomes a generic error", async () => {
    mockFetch(() => Promise.reject(new TypeError("offline")));
    expect((await authPost("/auth/login", {})).kind).toBe("error");
  });
});

describe("refresh and data calls", () => {
  test("concurrent refreshes share one request", async () => {
    mockFetch(() => json(200, { kind: "signed-in", user, accessToken: "at", expiresAt: Date.now() + 3_600_000 }));
    await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect(calls).toHaveLength(1);
  });

  test("a 401 refreshes once and retries with the new token", async () => {
    let issued = 0;
    mockFetch((url, init) => {
      if (url.endsWith("/auth/refresh")) {
        issued += 1;
        return json(200, { kind: "signed-in", user, accessToken: `at-${issued}`, expiresAt: Date.now() + 3_600_000 });
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === "Bearer at-2" ? json(200, { ok: true }) : json(401, { error: "expired" });
    });
    expect(await apiFetch<{ ok: boolean }>("/v1/me")).toEqual({ ok: true });
    expect(issued).toBe(2);
  });

  test("no session means a 401 ApiError, not a crash", async () => {
    mockFetch(() => json(401, { kind: "error", code: "NO_SESSION", message: "expired" }));
    const error = await apiFetch("/v1/me").then(
      () => null,
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(ApiError);
  });
});

test("service replies map onto the screens' results", () => {
  expect(toAuthResult({ kind: "password-reset" })).toEqual({ kind: "code-sent" });
  expect(toAuthResult({ kind: "challenge", challenge: "SMS_MFA", session: "s" }).kind).toBe("error");
  expect(toAuthResult({ kind: "challenge", challenge: "MFA_SETUP", session: "s", secretCode: "K" })).toEqual({
    kind: "challenge",
    challenge: "MFA_SETUP",
    session: "s",
    secretCode: "K",
  });
});

describe("why there is no session (decides demonstration vs. error)", () => {
  test("a refused refresh is a real sign-out", async () => {
    mockFetch(() => json(401, { kind: "error", code: "SESSION_EXPIRED", message: "Sign in again." }));
    expect(await refreshSession()).toBeNull();
    expect(sessionUnreachable()).toBe(false);
  });

  test("a network failure is not: the user may still be signed in", async () => {
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await refreshSession()).toBeNull();
    expect(sessionUnreachable()).toBe(true);
  });

  test("a gateway error without a reply is not either", async () => {
    mockFetch(() => new Response("Service Unavailable", { status: 503 }));
    expect(await refreshSession()).toBeNull();
    expect(sessionUnreachable()).toBe(true);
  });

  test("a successful refresh clears it", async () => {
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await refreshSession();
    mockFetch(() => json(200, { kind: "signed-in", user, accessToken: "at", expiresAt: Date.now() + 3_600_000 }));
    await refreshSession();
    expect(sessionUnreachable()).toBe(false);
  });
});
