# Authentication and authorization

**Status: implemented in `apps/api`, tested against an in-memory DynamoDB and
a fake Cognito, and not deployed.** Nothing runs in AWS until the
infrastructure PR is merged (merging an `infra/` PR runs `tofu apply` in CI).
The web app keeps sign-in switched off until `VITE_AUTH_MODE=cognito` and
`VITE_API_BASE_URL` are set at build time. Without them, `/login` remains a
preview and every page uses labelled sample data.

## Decisions

| Decision | Choice |
|---|---|
| Identity provider | The existing Cognito user pool `blanketrun` (`infra/cognito.tf`), the only user directory |
| Sign-in UI | Our own branded screens (`/login`), calling Cognito through our auth service |
| Better Auth | Not used: it needs its own server and user/session database, a second identity system next to Cognito |
| Token handling | An auth service (backend-for-frontend, `apps/api/src/auth`) on the API's domain |
| Sessions | **Server-side.** The browser holds an opaque random session id in an HttpOnly cookie. The Cognito refresh token stays in DynamoDB |
| Token storage in the browser | **No access or refresh token in localStorage or sessionStorage.** The access token is kept in memory only |
| Roles | Read from the user's DynamoDB record, never from the token or the request |

## Components

```
Browser (blanket-run.antiroot.tech, static)
   │  credentials, codes  (POST, JSON, X-BR-CSRF: 1)
   │                                 ▲ access token in the body (memory only)
   ▼                                 │ __Host-br_session cookie (opaque id)
Auth service  api.…/auth/*   Lambda "auth-api"  (no JWT authorizer)
   │  InitiateAuth (USER_PASSWORD_AUTH + SECRET_HASH), RespondToAuthChallenge,
   │  AssociateSoftwareToken, VerifySoftwareToken, SetUserMFAPreference,
   │  GetTokensFromRefreshToken, RevokeToken, ForgotPassword, ConfirmForgotPassword
   ▼
Cognito user pool "blanketrun", confidential app client "bff"

Browser ── Authorization: Bearer <access token> ──▶ HTTP API /v1  (JWT authorizer)
                                                      └─▶ Lambda "http-api":
                                                          USER#<sub> from DynamoDB → role, status, scopes
```

The app and the API share the registrable domain `antiroot.tech`, so the
session cookie is same-site and `SameSite=Strict` works. The API custom domain
is switched off by default in infra. Until it is on, the auth service is only
reachable on the `execute-api` hostname, which is cross-site, and sign-in from
the deployed app will not work. This is a deliberate gate, not a bug (see
`docs/backend.md`).

## Sign-in flow (`src/auth/routes.ts`)

1. `POST /auth/login {email, password}` → `InitiateAuth` `USER_PASSWORD_AUTH`
   with `SECRET_HASH`, called from the Lambda over TLS.
2. Cognito returns one of:
   - tokens: go to step 3;
   - `NEW_PASSWORD_REQUIRED` (an invited user): **Choose your password**, then
     `POST /auth/challenge`;
   - `SOFTWARE_TOKEN_MFA`: **Two-step verification**, then `POST /auth/challenge`;
   - `MFA_SETUP`: `AssociateSoftwareToken` returns the secret, and the user
     confirms a code (`VerifySoftwareToken`).
   The challenge handle returned to the page wraps Cognito's short-lived
   session and username; on its own it grants nothing.
3. The service loads `USER#<sub>`. `PENDING`, `SUSPENDED` or a missing user
   gets 403, and **the new refresh token is revoked straight away**. `INVITED`
   becomes `ACTIVE` at first sign-in.
4. **Platform admins must have TOTP.** If an admin has none, no session is
   created. The tokens are parked for 10 minutes under `MFASETUP#<hash>`, the
   page gets the TOTP secret, and the session is issued only after
   `VerifySoftwareToken` succeeds and TOTP is set as preferred. The handle is
   single-use.
5. A session is written to `SESSION#<sha256(id)>` with `{sub, refreshToken,
   expiresAt, ttl}`. The response sets
   `__Host-br_session=<id>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=…`
   and returns `{accessToken, expiresAt, user}` in the body.

Errors are generic: "Email or password is incorrect." for every credential
failure, and the same reply for a known or unknown email. **Forgot password**
always returns `code-sent`.

## Sessions, refresh and rotation (`src/auth/sessions.ts`)

- Only the SHA-256 of the session id is stored, so a leaked table row cannot
  be replayed as a cookie, and a leaked cookie never exposes a Cognito token.
- Session lifetime is `SESSION_DAYS` (default 7, at most 30, the refresh
  token's validity). Expiry is checked on every read, not left to DynamoDB TTL,
  which deletes lazily.
- `POST /auth/refresh` re-checks the user's status, then calls
  `GetTokensFromRefreshToken`. If Cognito returns a new refresh token
  (rotation on), the stored one is replaced. A revoked or rotated-away token
  deletes the session and returns 401.
- Cookie values that are not 43 base64url characters are rejected before any
  lookup.

## CSRF protection

- `SameSite=Strict`, with the `__Host-` prefix (no `Domain`, `Path=/`, `Secure`).
- Every `/auth/*` request must be `POST` with `Content-Type: application/json`
  and the header `X-BR-CSRF: 1` (which forces a CORS preflight), and its
  `Origin` must exactly match one of `ALLOWED_ORIGINS`. Anything else gets
  403, 405 or 415.
- CORS on the API: the exact app origin, `allow_credentials = true`, no wildcard.
- The data API uses a bearer token from memory, which a cross-site page cannot
  attach.

## Logout and revocation

- `POST /auth/logout` revokes the refresh token (`RevokeToken`, which also
  invalidates the access tokens issued from it), deletes the session, clears
  the cookie and returns 204.
- **Suspend user** (admin, `PATCH /v1/users/{sub}`) sets `SUSPENDED` and calls
  `AdminUserGlobalSignOut`. The data API checks status on **every request**, so
  a still-valid access token stops working at once.

## API authorization (`src/http/auth.ts`, `src/http/permissions.ts`)

1. **JWT authorizer** on every `/v1` route: issuer, audience (the web and bff
   clients), signature and expiry.
2. **In the handler**: `token_use` must be `access`. Then `USER#<sub>` is
   loaded: it must exist and be `ACTIVE`, and the Cognito group in the token
   must match the stored role ("Your access changed. Sign in again.").
   The caller's role and scopes come from that record only.
3. Every route calls `can(caller, action, {shelterId | centreId})`, where ids
   come **from the path or the stored record** (for example a reservation's
   `centreId`), never from the caller. Claims are always written under the
   caller's own `sub`.

| Action | Platform admin | Centre manager | Shelter manager | Volunteer | Operations viewer |
|---|---|---|---|---|---|
| Read dashboards, map, shelters, centres, summary | ✓ | ✓ | ✓ | ✓ | ✓ |
| Update shelter counts, set handover PIN, decide demand, plan/confirm a route change | ✓ | | own shelters | | |
| Record donations, process intake, see intake batches (they hold donor references) | ✓ | own centres | | | |
| Confirm pickup or cancel a reservation | ✓ | own centres | | own reservation | |
| Claim stock | ✓ | | | ✓ | |
| Confirm handover (shelter PIN) | ✓ | | | own reservation | |
| Users, invitations, access requests, audit log, demand policy, register shelters/centres | ✓ | | | | |

## Invitations and volunteer approval

- **No self sign-up.** The pool is set to `allow_admin_create_user_only` in
  the infra PR.
- **First admin:** created once by hand (runbook in `docs/backend.md`).
- **Invitation** (`POST /v1/users`, admin): `AdminCreateUser` (Cognito emails
  a temporary password), add to the role's group, and write `USER#sub` with
  status `INVITED` and its scope items in one transaction. Scopes must name
  existing shelters or centres.
- **Volunteers:** the public `POST /auth/access-request` writes `REQUEST#id`
  (`PENDING`, 30-day TTL) and always replies 202. **No Cognito user is created.**
  An admin approves (which runs the invitation flow as a volunteer) or rejects.
  The decision is conditional on `PENDING`, so two admins clicking at once
  invite once.

## Logging and audit

- Structured JSON logs. Request bodies, passwords, tokens, codes, PINs and
  cookies are never logged.
- Audit records (`AUDIT#<day>`) hold the actor `sub`, the action, the target
  id and counts, with no names, emails, phone numbers or free text. They are
  written in the same transaction as each stock change. Retention is 400 days.

## Not implemented yet (known gaps)

- Denied requests are not written to the audit log (only successful changes are).
- No CAPTCHA or proof-of-work on `/auth/access-request`. It relies on API
  Gateway throttling only.
- No admin MFA reset, user deletion or anonymisation, or invitation resend
  endpoint.
- Email is sent by Cognito's default sender (50 a day). Production needs SES.
- No integration test against a real Cognito pool. Cognito is replaced by a
  fake in tests (`test/helpers.ts`).

## Tests

`apps/api/test/auth.test.ts` and `http.test.ts` cover:

- CSRF and origin checks, and the cookie attributes;
- that the refresh token is kept server-side and the hash is used as the key;
- that a wrong password and an unknown email get the same reply;
- that pending users are refused and their token revoked;
- invited users setting a password;
- admin MFA enrolment (single-use, 10-minute expiry);
- refresh rotation, logout revocation, expiry and suspension;
- that forgot-password replies identically for known and unknown emails;
- that access requests create no Cognito user;
- the permission matrix, and ownership on every write route;
- that a forged group claim is refused.
