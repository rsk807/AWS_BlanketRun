import { randomUUID } from "node:crypto";

import { errorName, log } from "../log";
import { withinRate } from "../security/rate-limit";
import { writeAudit } from "../store/records";
import { AuthError, idTokenClaims, secondsLeft, type CognitoResult, type IdentityProvider } from "./cognito";
import { originJtiOf, revokeOrigin } from "./revocation";

import type { Doc } from "../store/dynamo";
import type { RequestRepo, UserRecord, UserRepo } from "../store/users";
import type { SessionStore } from "./sessions";

/**
 * The auth service ("backend for frontend") on the API's own domain.
 *
 * - The refresh token never reaches the browser. It is kept server-side
 *   against an opaque session id, which the browser holds in a
 *   `__Host-` cookie: HttpOnly, Secure, SameSite=Strict, Path=/.
 * - The access token is returned in the response body for the page to keep
 *   in memory only, and is sent as a bearer token to the data API.
 * - Every route is POST with JSON, an exact Origin match and the custom
 *   `X-BR-CSRF: 1` header (which forces a CORS preflight). Together with
 *   SameSite=Strict that rules out cross-site request forgery.
 * - Errors are generic, so responses never reveal whether an email exists.
 */
export const COOKIE = "__Host-br_session";

export interface AuthDeps {
  idp: IdentityProvider;
  sessions: SessionStore;
  users: UserRepo;
  requests: RequestRepo;
  doc: Doc;
  table: string;
  allowedOrigins: readonly string[];
  sessionDays: number;
  nowMs: () => number;
}

export interface AuthRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  cookies: Record<string, string>;
  body: Record<string, unknown>;
  /** The client address as API Gateway saw it (not a header the client sets). */
  sourceIp?: string;
}

export interface AuthResponse {
  status: number;
  body: unknown;
  cookies?: string[];
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const CODE = /^\d{6}$/;

const str = (v: unknown, max: number) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

const fail = (status: number, code: string, message: string): AuthResponse => ({
  status,
  body: { kind: "error", code, message },
});

const MESSAGES: Record<string, [number, string]> = {
  INVALID_CREDENTIALS: [401, "Email or password is incorrect."],
  RESET_REQUIRED: [409, "Your password must be reset. Use “Forgot password?”."],
  THROTTLED: [429, "Too many attempts. Wait a few minutes and try again."],
  CODE_MISMATCH: [400, "That code didn't work. Check it and try again."],
  CODE_EXPIRED: [400, "That code has expired. Request a new one."],
  WEAK_PASSWORD: [400, "Use at least 8 characters, with a lowercase letter and a number."],
  INVALID_SESSION: [400, "This step has expired. Start again."],
  UNAVAILABLE: [503, "Sign-in is unavailable right now. Try again shortly."],
};

function fromAuthError(err: unknown): AuthResponse {
  if (err instanceof AuthError) {
    const [status, message] = MESSAGES[err.code] ?? [400, "Something went wrong."];
    return fail(status, err.code, message);
  }
  throw err;
}

/** Parses the payload-v2 `cookies` array (`name=value` strings). */
export function parseCookies(list: readonly string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of list ?? []) {
    const i = c.indexOf("=");
    if (i > 0) out[c.slice(0, i).trim()] = c.slice(i + 1).trim();
  }
  return out;
}

export function sessionCookie(id: string, maxAgeSeconds: number) {
  return `${COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** Opaque challenge handle for the browser: Cognito's session plus the username it was issued for. */
const packChallenge = (session: string, username: string) =>
  Buffer.from(JSON.stringify({ s: session, u: username })).toString("base64url");
function unpackChallenge(v: string): { s: string; u: string } | null {
  try {
    const o = JSON.parse(Buffer.from(v, "base64url").toString("utf8")) as { s?: unknown; u?: unknown };
    return typeof o.s === "string" && typeof o.u === "string" ? { s: o.s, u: o.u } : null;
  } catch {
    return null;
  }
}

export const publicUser = (u: UserRecord) => ({
  sub: u.sub,
  email: u.email,
  // Shown to the person themselves and, in the People list, to administrators.
  name: u.name,
  role: u.role,
  status: u.status === "ACTIVE" ? "ACTIVE" : u.status === "SUSPENDED" ? "SUSPENDED" : "PENDING",
  shelterIds: u.shelterIds,
  centreIds: u.centreIds,
  // Changes with every admin edit; sent back as expectedVersion so a stale screen can't overwrite.
  version: u.version ?? 0,
});

/** Request checks shared by every route. Returns a response to send if the request is refused. */
export function guard(deps: AuthDeps, req: AuthRequest): AuthResponse | null {
  if (req.method !== "POST") return fail(405, "METHOD", "Use POST.");
  const origin = req.headers.origin ?? "";
  if (!deps.allowedOrigins.includes(origin)) return fail(403, "ORIGIN", "Request refused.");
  if (req.headers["x-br-csrf"] !== "1") return fail(403, "CSRF", "Request refused.");
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return fail(415, "CONTENT_TYPE", "Send JSON.");
  }
  return null;
}

/** Tokens for a user whose identity came from Cognito itself (ID token over TLS, or a stored enrolment). */
interface VerifiedSignIn {
  sub: string;
  username: string;
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  /** True once this sign-in has passed (or just enrolled) TOTP. */
  mfaDone: boolean;
}

async function finishSignIn(deps: AuthDeps, tokens: VerifiedSignIn): Promise<AuthResponse> {
  const now = deps.nowMs();
  const claims = { sub: tokens.sub, username: tokens.username };
  const user = await deps.users.get(claims.sub);
  const refuse = async (code: string, message: string) => {
    if (tokens.refreshToken) await deps.idp.revoke(tokens.refreshToken).catch(() => undefined);
    return fail(403, code, message);
  };
  if (!user) return refuse("NOT_SET_UP", "Your account has not been set up yet. Contact a coordinator.");
  if (user.status === "PENDING") return refuse("PENDING", "Your account is waiting for approval.");
  if (user.status === "SUSPENDED") return refuse("SUSPENDED", "Your account is not active. Contact a coordinator.");
  if (!tokens.refreshToken) return fail(503, "UNAVAILABLE", "Sign-in is unavailable right now. Try again shortly.");

  // Platform admins must use an authenticator app. Until one is enrolled no
  // session is issued: enrolment continues through /auth/challenge MFA_SETUP.
  if (user.role === "PLATFORM_ADMIN" && !tokens.mfaDone && !(await deps.idp.hasTotp(tokens.accessToken))) {
    const { secretCode } = await deps.idp.associateTotp({ accessToken: tokens.accessToken });
    const pendingId = await deps.sessions.createPendingMfa(
      { sub: user.sub, username: claims.username, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
      now,
    );
    return {
      status: 200,
      body: { kind: "challenge", challenge: "MFA_SETUP", session: `local.${pendingId}`, secretCode },
    };
  }

  if (user.status === "INVITED") await deps.users.setStatus(user.sub, "ACTIVE");
  const session = await deps.sessions.create(
    {
      sub: user.sub,
      username: claims.username,
      refreshToken: tokens.refreshToken,
      originJti: originJtiOf(tokens.accessToken),
    },
    now,
    deps.sessionDays,
  );
  await writeAudit(deps.doc, deps.table, {
    actor: user.sub,
    action: "auth.sign_in",
    target: `USER#${user.sub}`,
    ref: randomUUID(),
    nowMs: now,
  });
  return {
    status: 200,
    body: {
      kind: "signed-in",
      user: publicUser({ ...user, status: "ACTIVE" }),
      accessToken: tokens.accessToken,
      expiresAt: now + tokens.expiresIn * 1000,
    },
    cookies: [sessionCookie(session.id, Math.floor((session.expiresAt - now) / 1000))],
  };
}

async function handleCognito(deps: AuthDeps, result: CognitoResult, mfaDone = false): Promise<AuthResponse> {
  if (result.kind === "tokens") {
    const claims = idTokenClaims(result.idToken);
    return finishSignIn(deps, {
      sub: claims.sub,
      username: claims.username,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      mfaDone,
    });
  }
  if (result.name === "MFA_SETUP") {
    const { secretCode, session } = await deps.idp.associateTotp({ session: result.session });
    return {
      status: 200,
      body: {
        kind: "challenge",
        challenge: "MFA_SETUP",
        session: packChallenge(session ?? result.session, result.username),
        secretCode,
      },
    };
  }
  if (result.name === "NEW_PASSWORD_REQUIRED" || result.name === "SOFTWARE_TOKEN_MFA") {
    return {
      status: 200,
      body: { kind: "challenge", challenge: result.name, session: packChallenge(result.session, result.username) },
    };
  }
  return fail(400, "UNSUPPORTED_CHALLENGE", "This sign-in step isn't supported. Contact a coordinator.");
}

/**
 * Per-address limits on the public sign-in steps. API Gateway's route limit
 * is shared by everyone; these stop one address from guessing passwords or
 * TOTP codes, or from using up Cognito's daily email quota with reset
 * requests. Generous, because many people can share one mobile-network
 * address. Every attempt counts, before Cognito is called.
 */
export const SIGN_IN_LIMITS = {
  "sign-in": {
    limit: 90,
    windowMs: 15 * 60_000,
    message: "Too many sign-in attempts from this network. Wait 15 minutes and try again.",
  },
  recovery: {
    limit: 10,
    windowMs: 3600_000,
    message: "Too many password-reset requests from this network. Try again in an hour.",
  },
} as const;

/** Undefined when allowed; a 429 when this address is over its limit. */
async function overLimit(deps: AuthDeps, req: AuthRequest, bucket: keyof typeof SIGN_IN_LIMITS) {
  const rule = SIGN_IN_LIMITS[bucket];
  try {
    if (
      await withinRate(deps.doc, deps.table, bucket, req.sourceIp ?? "unknown", rule.limit, rule.windowMs, deps.nowMs())
    )
      return undefined;
  } catch (err) {
    // The counter is a safeguard, not a gate: if DynamoDB can't count, sign-in
    // still works (Cognito's own per-account lockout still applies).
    log.warn("auth.rate_check_failed", { bucket, error: errorName(err) });
    return undefined;
  }
  log.warn("auth.rate_limited", { bucket });
  return fail(429, "TOO_MANY_ATTEMPTS", rule.message);
}

export async function routeAuth(deps: AuthDeps, req: AuthRequest): Promise<AuthResponse> {
  const refused = guard(deps, req);
  if (refused) return refused;
  const b = req.body;
  try {
    switch (req.path.replace(/\/+$/, "")) {
      case "/auth/login": {
        const email = str(b.email, 254)?.trim().toLowerCase();
        const password = str(b.password, 256);
        if (!email || !EMAIL.test(email) || !password)
          return fail(400, "INVALID_INPUT", "Enter your email and password.");
        const limited = await overLimit(deps, req, "sign-in");
        if (limited) return limited;
        return await handleCognito(deps, await deps.idp.passwordAuth(email, password));
      }

      case "/auth/challenge": {
        const challenge = b.challenge;
        const session = str(b.session, 4096);
        if (!session) return fail(400, "INVALID_SESSION", "This step has expired. Start again.");
        const limited = await overLimit(deps, req, "sign-in");
        if (limited) return limited;

        if (challenge === "MFA_SETUP" && session.startsWith("local.")) {
          const code = str(b.code, 6);
          if (!code || !CODE.test(code)) return fail(400, "INVALID_INPUT", "Enter the 6-digit code.");
          const pendingId = session.slice("local.".length);
          const pending = await deps.sessions.takePendingMfa(pendingId, deps.nowMs());
          if (!pending) return fail(400, "INVALID_SESSION", "This step has expired. Sign in again.");
          await deps.idp.verifyTotp({ accessToken: pending.accessToken, code });
          await deps.idp.preferTotp(pending.accessToken);
          await deps.sessions.dropPendingMfa(pendingId);
          return await finishSignIn(deps, {
            sub: pending.sub,
            username: pending.username,
            accessToken: pending.accessToken,
            refreshToken: pending.refreshToken,
            // The token was issued at the password step; it has less than a
            // full lifetime left.
            expiresIn: secondsLeft(pending.accessToken, deps.nowMs()),
            mfaDone: true,
          });
        }

        const packed = unpackChallenge(session);
        if (!packed) return fail(400, "INVALID_SESSION", "This step has expired. Start again.");
        if (challenge === "NEW_PASSWORD_REQUIRED") {
          const pw = str(b.newPassword, 256);
          if (!pw) return fail(400, "INVALID_INPUT", "Choose a new password.");
          return await handleCognito(deps, await deps.idp.respond(challenge, packed.s, packed.u, { NEW_PASSWORD: pw }));
        }
        if (challenge === "SOFTWARE_TOKEN_MFA") {
          const code = str(b.code, 6);
          if (!code || !CODE.test(code)) return fail(400, "INVALID_INPUT", "Enter the 6-digit code.");
          return await handleCognito(
            deps,
            await deps.idp.respond(challenge, packed.s, packed.u, { SOFTWARE_TOKEN_MFA_CODE: code }),
            true,
          );
        }
        if (challenge === "MFA_SETUP") {
          const code = str(b.code, 6);
          if (!code || !CODE.test(code)) return fail(400, "INVALID_INPUT", "Enter the 6-digit code.");
          const verified = await deps.idp.verifyTotp({ session: packed.s, code });
          return await handleCognito(
            deps,
            await deps.idp.respond("MFA_SETUP", verified.session ?? packed.s, packed.u, {}),
            true,
          );
        }
        return fail(400, "INVALID_INPUT", "Unknown step.");
      }

      case "/auth/refresh": {
        const id = req.cookies[COOKIE];
        const now = deps.nowMs();
        const session = id ? await deps.sessions.get(id, now) : null;
        if (!id || !session)
          return { ...fail(401, "NO_SESSION", "Your session has expired. Sign in again."), cookies: [clearCookie()] };
        const user = await deps.users.get(session.sub);
        if (!user || user.status !== "ACTIVE") {
          await deps.sessions.delete(id);
          await deps.idp.revoke(session.refreshToken).catch(() => undefined);
          return { ...fail(403, "INACTIVE", "Your account is not active."), cookies: [clearCookie()] };
        }
        let tokens;
        try {
          tokens = await deps.idp.refresh(session.refreshToken);
        } catch (err) {
          if (err instanceof AuthError && err.code === "INVALID_CREDENTIALS") {
            // Revoked, rotated away or signed out everywhere.
            await deps.sessions.delete(id);
            return { ...fail(401, "NO_SESSION", "Your session has expired. Sign in again."), cookies: [clearCookie()] };
          }
          throw err;
        }
        // With rotation on, Cognito returns a new refresh token and the old one stops working.
        if (tokens.refreshToken && tokens.refreshToken !== session.refreshToken) {
          await deps.sessions.rotate(id, tokens.refreshToken);
        }
        return {
          status: 200,
          body: {
            kind: "signed-in",
            user: publicUser(user),
            accessToken: tokens.accessToken,
            expiresAt: now + tokens.expiresIn * 1000,
          },
        };
      }

      case "/auth/logout": {
        const id = req.cookies[COOKIE];
        const session = id ? await deps.sessions.get(id, deps.nowMs()) : null;
        if (id && session) {
          // Revoking the refresh token also invalidates access tokens issued from it.
          await deps.idp.revoke(session.refreshToken).catch(() => undefined);
          // API Gateway doesn't see Cognito's revocation, so also mark this
          // sign-in revoked for the data API.
          if (session.originJti) await revokeOrigin(deps.doc, deps.table, session.originJti, deps.nowMs());
          await deps.sessions.delete(id);
          await writeAudit(deps.doc, deps.table, {
            actor: session.sub,
            action: "auth.sign_out",
            target: `USER#${session.sub}`,
            ref: randomUUID(),
            nowMs: deps.nowMs(),
          });
        }
        return { status: 204, body: null, cookies: [clearCookie()] };
      }

      case "/auth/forgot": {
        const email = str(b.email, 254)?.trim().toLowerCase();
        if (!email || !EMAIL.test(email)) return fail(400, "INVALID_INPUT", "Enter an email address.");
        const limited = await overLimit(deps, req, "recovery");
        if (limited) return limited;
        try {
          await deps.idp.forgotPassword(email);
        } catch (err) {
          // Same answer whether or not the address has an account.
          if (!(err instanceof AuthError && err.code === "INVALID_CREDENTIALS")) throw err;
        }
        return { status: 200, body: { kind: "code-sent" } };
      }

      case "/auth/confirm-forgot": {
        const email = str(b.email, 254)?.trim().toLowerCase();
        const code = str(b.code, 6);
        const pw = str(b.newPassword, 256);
        if (!email || !code || !CODE.test(code) || !pw)
          return fail(400, "INVALID_INPUT", "Enter the code and a new password.");
        const limited = await overLimit(deps, req, "recovery");
        if (limited) return limited;
        await deps.idp.confirmForgotPassword(email, code, pw);
        return { status: 200, body: { kind: "password-reset" } };
      }

      case "/auth/access-request": {
        // Public: a volunteer asks for an account. Nothing is created in Cognito
        // until an admin approves. Always the same answer, so it can't be used to
        // probe which emails are known.
        const name = str(b.name, 120)?.trim();
        const email = str(b.email, 254)?.trim().toLowerCase();
        const note = typeof b.note === "string" ? b.note.slice(0, 500) : "";
        if (!name || !email || !EMAIL.test(email)) return fail(400, "INVALID_INPUT", "Enter your name and email.");
        // A few requests per address per hour: generous for a shared mobile
        // network, but a script can't fill the admins' queue.
        if (
          !(await withinRate(
            deps.doc,
            deps.table,
            "access-request",
            req.sourceIp ?? "unknown",
            5,
            3600_000,
            deps.nowMs(),
          ))
        ) {
          return fail(429, "TOO_MANY_REQUESTS", "Too many requests from this network. Try again in an hour.");
        }
        // One pending request per email ("exists" is answered the same way).
        await deps.requests.create(
          { id: randomUUID(), name, email, note, status: "PENDING", createdAt: new Date(deps.nowMs()).toISOString() },
          30 * 24 * 3600,
        );
        return { status: 202, body: { kind: "request-received" } };
      }
    }
    return fail(404, "NOT_FOUND", "Not found.");
  } catch (err) {
    return fromAuthError(err);
  }
}
