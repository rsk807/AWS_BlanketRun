import { describe, expect, test } from "bun:test";

import { isRevoked, originJtiOf } from "../src/auth/revocation";
import { COOKIE, parseCookies, routeAuth, type AuthDeps, type AuthRequest } from "../src/auth/routes";
import { dynamoSessionStore, hashId, unseal } from "../src/auth/sessions";
import { resolveCaller } from "../src/http/auth";
import { NOW, T, world } from "./helpers";

const ORIGIN = "https://blanket-run.antiroot.tech";

async function setup() {
  const w = await world();
  let now = NOW;
  const deps: AuthDeps = {
    idp: w.idp,
    sessions: dynamoSessionStore(w.doc, T),
    users: w.deps.users,
    requests: w.deps.requests,
    doc: w.doc,
    table: T,
    allowedOrigins: [ORIGIN],
    sessionDays: 7,
    nowMs: () => now,
  };
  w.idp.passwords.set("volunteer@example.org", { sub: "volunteer", password: "winter-2026" });
  w.idp.passwords.set("admin@example.org", { sub: "admin", password: "winter-2026" });
  const call = (path: string, body: Record<string, unknown> = {}, extra: Partial<AuthRequest> = {}) =>
    routeAuth(deps, {
      method: "POST",
      path,
      headers: { origin: ORIGIN, "x-br-csrf": "1", "content-type": "application/json", ...extra.headers },
      cookies: extra.cookies ?? {},
      body,
      sourceIp: extra.sourceIp,
      ...(extra.method ? { method: extra.method } : {}),
    });
  return { ...w, deps, call, advance: (ms: number) => (now += ms) };
}

const cookieValue = (cookies: string[] | undefined) => {
  const c = cookies?.find((x) => x.startsWith(`${COOKIE}=`));
  return c ? c.slice(COOKIE.length + 1).split(";")[0]! : null;
};

describe("request checks", () => {
  test("a foreign origin, a missing CSRF header, a GET or a form post are refused", async () => {
    const { call } = await setup();
    const login = { email: "volunteer@example.org", password: "winter-2026" };
    expect((await call("/auth/login", login, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await call("/auth/login", login, { headers: { "x-br-csrf": undefined } })).status).toBe(403);
    expect((await call("/auth/login", login, { method: "GET" })).status).toBe(405);
    expect(
      (await call("/auth/login", login, { headers: { "content-type": "application/x-www-form-urlencoded" } })).status,
    ).toBe(415);
  });
});

describe("sign-in", () => {
  test("issues an HttpOnly, Secure, SameSite=Strict host cookie and keeps the refresh token server-side", async () => {
    const { call, fake } = await setup();
    const res = await call("/auth/login", { email: "Volunteer@Example.org", password: "winter-2026" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ kind: "signed-in", user: { role: "VOLUNTEER" } });
    expect(JSON.stringify(res.body)).not.toContain("rt-");
    const set = res.cookies![0]!;
    expect(set).toContain("HttpOnly");
    expect(set).toContain("Secure");
    expect(set).toContain("SameSite=Strict");
    expect(set).toContain("Path=/");
    expect(set).not.toContain("Domain=");
    const id = cookieValue(res.cookies)!;
    const stored = fake.get(`SESSION#${hashId(id)}`, "SESSION")!;
    // The row holds no usable token: only ciphertext keyed by the cookie, which is never stored.
    expect(stored.refreshToken).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain("rt-volunteer-");
    expect(unseal(id, "refresh", `SESSION#${hashId(id)}`, String(stored.refreshTokenSealed))).toMatch(/^rt-volunteer-/);
    // Under any other cookie value, or moved to another row, it doesn't open.
    expect(
      unseal(
        id.replace(/^./, (c) => (c === "A" ? "B" : "A")),
        "refresh",
        `SESSION#${hashId(id)}`,
        String(stored.refreshTokenSealed),
      ),
    ).toBeNull();
    expect(unseal(id, "refresh", "SESSION#other", String(stored.refreshTokenSealed))).toBeNull();
    expect(fake.get(`SESSION#${id}`, "SESSION")).toBeUndefined(); // only the hash is a key
  });

  test("a wrong password and an unknown email get the same answer", async () => {
    const { call } = await setup();
    const a = await call("/auth/login", { email: "volunteer@example.org", password: "nope" });
    const b = await call("/auth/login", { email: "ghost@example.org", password: "nope" });
    expect(a).toEqual(b);
    expect(a.status).toBe(401);
  });

  test("a pending account gets no session, and its refresh token is revoked", async () => {
    const { call, deps, idp } = await setup();
    await deps.users.setStatus("volunteer", "PENDING");
    const res = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    expect(res).toMatchObject({ status: 403, body: { code: "PENDING" } });
    expect(res.cookies).toBeUndefined();
    expect(idp.calls).toContain("revoke");
  });

  test("an invited user sets a password, then is active", async () => {
    const { call, idp, deps } = await setup();
    await deps.users.setStatus("volunteer", "INVITED");
    idp.passwords.set("volunteer@example.org", {
      sub: "volunteer",
      password: "temp-pass1",
      challenge: "NEW_PASSWORD_REQUIRED",
    });
    const first = await call("/auth/login", { email: "volunteer@example.org", password: "temp-pass1" });
    expect(first.body).toMatchObject({ kind: "challenge", challenge: "NEW_PASSWORD_REQUIRED" });
    const session = (first.body as { session: string }).session;
    const done = await call("/auth/challenge", {
      challenge: "NEW_PASSWORD_REQUIRED",
      session,
      newPassword: "a-new-pass9",
    });
    expect(done.status).toBe(200);
    expect((await deps.users.get("volunteer"))!.status).toBe("ACTIVE");
  });
});

describe("admin MFA", () => {
  test("an admin without an authenticator must enrol before any session exists", async () => {
    const { call, fake, idp } = await setup();
    const res = await call("/auth/login", { email: "admin@example.org", password: "winter-2026" });
    expect(res.body).toMatchObject({ kind: "challenge", challenge: "MFA_SETUP", secretCode: "JBSWY3DPEHPK3PXP" });
    expect(res.cookies).toBeUndefined();
    const sessionRows = () => [...fake.items.values()].filter((i) => String(i.pk).startsWith("SESSION#"));
    expect(sessionRows()).toHaveLength(0);
    const session = (res.body as { session: string }).session;
    // The enrolment row holds the admin's tokens only as ciphertext.
    const enrol = [...fake.items.values()].find((i) => String(i.pk).startsWith("MFASETUP#"))!;
    expect(enrol.accessToken).toBeUndefined();
    expect(enrol.refreshToken).toBeUndefined();
    expect(JSON.stringify(enrol)).not.toMatch(/at-admin-|rt-admin-/);

    const wrong = await call("/auth/challenge", { challenge: "MFA_SETUP", session, code: "000000" });
    expect(wrong.status).toBe(400);
    const ok = await call("/auth/challenge", { challenge: "MFA_SETUP", session, code: "123456" });
    expect(ok.status).toBe(200);
    // Expiry comes from the token itself (15 minutes from issue, 5 already
    // spent enrolling), not an assumed hour.
    expect((ok.body as { expiresAt: number }).expiresAt).toBeLessThanOrEqual(NOW + 900_000);
    expect(cookieValue(ok.cookies)).toBeTruthy();
    expect(sessionRows()).toHaveLength(1);
    expect(idp.calls).toContain("prefer");
    // The enrolment handle is single-use.
    expect((await call("/auth/challenge", { challenge: "MFA_SETUP", session, code: "123456" })).status).toBe(400);
  });

  test("an enrolment handle expires after ten minutes", async () => {
    const { call, advance } = await setup();
    const res = await call("/auth/login", { email: "admin@example.org", password: "winter-2026" });
    advance(11 * 60_000);
    const late = await call("/auth/challenge", {
      challenge: "MFA_SETUP",
      session: (res.body as { session: string }).session,
      code: "123456",
    });
    expect(late.status).toBe(400);
  });
});

describe("session lifecycle", () => {
  test("a session stored before sealing still refreshes, and is sealed on first use", async () => {
    const { call, fake } = await setup();
    const login = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    const id = cookieValue(login.cookies)!;
    const pk = `SESSION#${hashId(id)}`;
    const row = fake.get(pk, "SESSION")!;
    const token = unseal(id, "refresh", pk, String(row.refreshTokenSealed))!;
    const { refreshTokenSealed: _drop, ...legacy } = row;
    fake.put({ ...legacy, refreshToken: token }); // the old plaintext shape
    expect((await call("/auth/refresh", {}, { cookies: { [COOKIE]: id } })).status).toBe(200);
    const upgraded = fake.get(pk, "SESSION")!;
    expect(upgraded.refreshToken).toBeUndefined();
    expect(typeof upgraded.refreshTokenSealed).toBe("string");
  });

  test("refresh rotates the stored token; logout revokes it and clears the cookie", async () => {
    const { call, fake, idp } = await setup();
    idp.rotate = true;
    const login = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    const id = cookieValue(login.cookies)!;
    const open = () =>
      unseal(
        id,
        "refresh",
        `SESSION#${hashId(id)}`,
        String(fake.get(`SESSION#${hashId(id)}`, "SESSION")!.refreshTokenSealed),
      );
    const before = open()!;

    const r = await call("/auth/refresh", {}, { cookies: { [COOKIE]: id } });
    expect(r.status).toBe(200);
    const after = open()!;
    expect(after).not.toBe(before);

    const out = await call("/auth/logout", {}, { cookies: { [COOKIE]: id } });
    expect(out.status).toBe(204);
    expect(out.cookies![0]).toContain("Max-Age=0");
    expect(idp.revoked.has(after)).toBe(true);
    expect((await call("/auth/refresh", {}, { cookies: { [COOKIE]: id } })).status).toBe(401);
  });

  test("logout also refuses the session's access tokens at the data API, including refreshed ones", async () => {
    const { call, fake, deps } = await setup();
    const login = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    const id = cookieValue(login.cookies)!;
    const first = (login.body as { accessToken: string }).accessToken;
    const refreshed = ((await call("/auth/refresh", {}, { cookies: { [COOKIE]: id } })).body as { accessToken: string })
      .accessToken;
    const origin = originJtiOf(first)!;
    expect(origin).toBeTruthy();
    expect(originJtiOf(refreshed)).toBe(origin);
    const check = (jti: string) => isRevoked(deps.doc, deps.table, jti);
    const claims = { sub: "volunteer", groups: ["volunteer"], originJti: origin };
    expect((await resolveCaller(deps.users, claims, check)).ok).toBe(true);

    expect((await call("/auth/logout", {}, { cookies: { [COOKIE]: id } })).status).toBe(204);
    expect(await resolveCaller(deps.users, claims, check)).toMatchObject({ ok: false, status: 401 });
    // The marker expires on its own after the tokens would have.
    expect(Number(fake.get(`REVOKED#${origin}`, "JTI")!.ttl)).toBeGreaterThan(0);
    // Another sign-in of the same user is unaffected.
    const other = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    const otherOrigin = originJtiOf((other.body as { accessToken: string }).accessToken)!;
    expect(otherOrigin).not.toBe(origin);
    expect((await resolveCaller(deps.users, { ...claims, originJti: otherOrigin }, check)).ok).toBe(true);
  });

  test("an expired session is refused even before DynamoDB's TTL removes it", async () => {
    const { call, advance } = await setup();
    const login = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    advance(8 * 24 * 3600_000);
    const r = await call("/auth/refresh", {}, { cookies: { [COOKIE]: cookieValue(login.cookies)! } });
    expect(r.status).toBe(401);
  });

  test("suspension ends the session at the next refresh", async () => {
    const { call, deps } = await setup();
    const login = await call("/auth/login", { email: "volunteer@example.org", password: "winter-2026" });
    await deps.users.setStatus("volunteer", "SUSPENDED");
    const r = await call("/auth/refresh", {}, { cookies: { [COOKIE]: cookieValue(login.cookies)! } });
    expect(r.status).toBe(403);
  });

  test("malformed cookies are rejected without a lookup", async () => {
    const { call } = await setup();
    expect((await call("/auth/refresh", {}, { cookies: { [COOKIE]: "../../etc" } })).status).toBe(401);
  });
});

describe("recovery and access requests", () => {
  test("password reset never reveals whether the email has an account", async () => {
    const { call } = await setup();
    const known = await call("/auth/forgot", { email: "volunteer@example.org" });
    const unknown = await call("/auth/forgot", { email: "ghost@example.org" });
    expect(known).toEqual(unknown);
  });

  test("a public access request creates nothing in Cognito until approved", async () => {
    const { call, idp, deps } = await setup();
    const res = await call("/auth/access-request", { name: "New Volunteer", email: "new@example.org" });
    expect(res.status).toBe(202);
    expect(idp.invited).toHaveLength(0);
    expect((await deps.requests.listPending()).requests).toHaveLength(1);
  });
});

test("payload v2 cookies parse", () => {
  expect(parseCookies([`${COOKIE}=abc`, "other=1=2"])).toEqual({ [COOKIE]: "abc", other: "1=2" });
});

describe("access requests can't be used to flood the admins", () => {
  test("one pending request per email; the answer is the same either way", async () => {
    const { call, deps, fake } = await setup();
    const body = { name: "Asha", email: "asha@example.org", note: "" };
    const first = await call("/auth/access-request", body, { sourceIp: "203.0.113.5" });
    const again = await call(
      "/auth/access-request",
      { ...body, email: "ASHA@example.org" },
      { sourceIp: "198.51.100.7" },
    );
    expect(first).toEqual(again);
    expect(first.status).toBe(202);
    expect((await deps.requests.listPending()).requests).toHaveLength(1);
    // The guard key holds a hash, never the email.
    expect([...fake.items.keys()].some((k) => k.includes("asha@"))).toBe(false);
  });

  test("a decided request frees the email for a new request", async () => {
    const { call, deps } = await setup();
    await call("/auth/access-request", { name: "Ben", email: "ben@example.org" }, { sourceIp: "203.0.113.5" });
    const [pending] = (await deps.requests.listPending()).requests;
    expect(
      await deps.requests.decide(pending!.id, "REJECTED", "admin", "2026-12-19T12:00:00.000Z", {
        actor: "admin",
        action: "access_request.reject",
        target: `REQUEST#${pending!.id}`,
        ref: pending!.id,
        nowMs: NOW,
      }),
    ).toBe(true);
    await call("/auth/access-request", { name: "Ben", email: "ben@example.org" }, { sourceIp: "203.0.113.5" });
    expect((await deps.requests.listPending()).requests).toHaveLength(1);
  });

  test("more than 5 requests an hour from one address are refused", async () => {
    const { call, deps, advance } = await setup();
    const from = (n: number, ip: string) =>
      call("/auth/access-request", { name: "X", email: `x${n}@example.org` }, { sourceIp: ip });
    for (let i = 0; i < 5; i++) expect((await from(i, "203.0.113.9")).status).toBe(202);
    expect((await from(5, "203.0.113.9")).status).toBe(429);
    expect((await from(6, "198.51.100.1")).status).toBe(202); // another address is unaffected
    advance(3600_000);
    expect((await from(7, "203.0.113.9")).status).toBe(202);
    expect((await deps.requests.listPending()).requests).toHaveLength(7);
  });
});

describe("per-address limits on sign-in", () => {
  const login = (call: Awaited<ReturnType<typeof setup>>["call"], ip: string) =>
    call("/auth/login", { email: "volunteer@example.org", password: "wrong-guess" }, { sourceIp: ip });

  test("one address is stopped after 90 attempts in 15 minutes, before Cognito is asked", async () => {
    const { call, idp, advance } = await setup();
    for (let i = 0; i < 90; i++) expect((await login(call, "203.0.113.20")).status).toBe(401);
    const asked = idp.calls.length;
    const refused = await login(call, "203.0.113.20");
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    expect(idp.calls.length).toBe(asked);
    // Another address, and the right password from it, still work.
    expect(
      (
        await call(
          "/auth/login",
          { email: "volunteer@example.org", password: "winter-2026" },
          { sourceIp: "198.51.100.20" },
        )
      ).status,
    ).toBe(200);
    advance(15 * 60_000);
    expect((await login(call, "203.0.113.20")).status).toBe(401);
  });

  test("TOTP and new-password steps count towards the same limit", async () => {
    const { call } = await setup();
    for (let i = 0; i < 90; i++) await login(call, "203.0.113.21");
    const res = await call(
      "/auth/challenge",
      { challenge: "SOFTWARE_TOKEN_MFA", session: "anything", code: "123456" },
      { sourceIp: "203.0.113.21" },
    );
    expect(res.status).toBe(429);
  });

  test("password resets are limited to 10 an hour per address", async () => {
    const { call, idp } = await setup();
    const forgot = () => call("/auth/forgot", { email: "volunteer@example.org" }, { sourceIp: "203.0.113.22" });
    for (let i = 0; i < 10; i++) expect((await forgot()).status).toBe(200);
    expect((await forgot()).status).toBe(429);
    expect(idp.calls.filter((c) => c.startsWith("forgot:"))).toHaveLength(10);
    const confirm = await call(
      "/auth/confirm-forgot",
      { email: "volunteer@example.org", code: "123456", newPassword: "x" },
      { sourceIp: "203.0.113.22" },
    );
    expect(confirm.status).toBe(429);
  });

  test("if the counter can't be written, sign-in still works", async () => {
    const { call, fake } = await setup();
    fake.failNext("Update");
    const res = await call(
      "/auth/login",
      { email: "volunteer@example.org", password: "winter-2026" },
      { sourceIp: "203.0.113.23" },
    );
    expect(res.status).toBe(200);
  });
});
