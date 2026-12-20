import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { apiFetch, ApiError, authPost, MAX_IN_FLIGHT, resetSessionForTests, retryDelayMs } from "./api-session";

const BASE = "https://api.example.org";
const user = { sub: "u1", email: "v@example.org", role: "VOLUNTEER", status: "ACTIVE", shelterIds: [], centreIds: [] };
const realFetch = globalThis.fetch;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let handler: (url: string, init: RequestInit) => Promise<Response>;
beforeEach(async () => {
  resetSessionForTests();
  process.env.VITE_API_BASE_URL = BASE;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) =>
    url.endsWith("/auth/login")
      ? json(200, { kind: "signed-in", user, accessToken: "at", expiresAt: Date.now() + 3_600_000 })
      : handler(url, init)) as typeof fetch;
  await authPost("/auth/login", { email: "v@example.org", password: "x" });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.VITE_API_BASE_URL;
});

describe("API calls stay within the account's Lambda concurrency", () => {
  test(`at most ${MAX_IN_FLIGHT} calls in flight, however many are started`, async () => {
    let now = 0;
    let peak = 0;
    handler = async () => {
      now += 1;
      peak = Math.max(peak, now);
      await new Promise((r) => setTimeout(r, 5));
      now -= 1;
      return json(200, { ok: true });
    };
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => apiFetch(`/v1/x/${i}`)));
    expect(all).toHaveLength(20);
    expect(peak).toBe(MAX_IN_FLIGHT);
    // Two per tab keeps a few tabs' simultaneous re-reads under the account's 10.
    expect(MAX_IN_FLIGHT).toBe(2);
  });

  test("a throttled read is retried and then succeeds", async () => {
    let n = 0;
    handler = async () => (++n === 1 ? json(503, { message: "Service Unavailable" }) : json(200, { ok: true }));
    expect(await apiFetch<{ ok: boolean }>("/v1/centres")).toEqual({ ok: true });
    expect(n).toBe(2);
  });

  test("a throttled write is not retried, so it is never applied twice", async () => {
    let n = 0;
    handler = async () => {
      n += 1;
      return json(503, { error: "throttled" });
    };
    const err = await apiFetch("/v1/reservations", { method: "POST", body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect(n).toBe(1);
  });

  test("retry schedule: reads only, 503/429 only, two retries", () => {
    expect(retryDelayMs("GET", 503, 0, 0.5)).toBe(400);
    expect(retryDelayMs("GET", 429, 1, 0.5)).toBe(1200);
    expect(retryDelayMs("GET", 503, 2, 0.5)).toBeNull();
    expect(retryDelayMs("GET", 500, 0)).toBeNull();
    expect(retryDelayMs("POST", 503, 0)).toBeNull();
  });
});
