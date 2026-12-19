# Authentication and authorization design

**Status: design only. Nothing in this document is implemented.** The web app
has no sign-in: `/login` is a design preview with sign-in switched off
(`AUTH_ENABLED = false` in `apps/web/src/lib/auth-mode.ts`), it sends nothing
anywhere, and every page stays open on sample data. Building this needs its own
reviewed backend PR and infrastructure PR. Merging an `infra/` PR runs
`tofu apply` in CI, so that PR is the provisioning step.

## Decisions

| Decision | Choice |
|---|---|
| Identity provider | The existing Cognito user pool `blanketrun` (`infra/cognito.tf`). It is the only user directory |
| Sign-in UI | Our own branded screens (`/login`), calling Cognito through our auth service. Cognito managed login (the pool domain) stays as a fallback for recovery |
| Better Auth | Not used. It needs its own server and user/session database: a second identity system next to Cognito |
| Token handling | A small auth service (backend-for-frontend) on the API's domain. The browser never holds a refresh token |
| Token storage in the browser | **No access or refresh token is ever written to localStorage or sessionStorage.** The access token lives in memory only |

## Components

```
Browser (blanket-run.antiroot.tech, static)
   │  credentials, MFA codes                ▲ access token (memory only)
   ▼                                        │ refresh token as HttpOnly cookie
Auth service  (api.blanket-run.antiroot.tech/auth/*, Lambda)
   │  InitiateAuth, RespondToAuthChallenge, GetTokensFromRefreshToken,
   │  RevokeToken, ForgotPassword, ConfirmForgotPassword
   ▼
Cognito user pool "blanketrun" (existing)

Browser ── Authorization: Bearer <access token> ──▶ HTTP API /v1 (JWT authorizer)
                                                      └─▶ handlers: role + ownership checks in DynamoDB
```

The app and the API share the registrable domain `antiroot.tech`, so the
refresh cookie is same-site and `SameSite=Strict` works.

## Sign-in flow

1. `POST /auth/login {email, password}`. The auth service runs SRP
   (`USER_SRP_AUTH`) against the existing public app client. If the pool later
   gets a confidential client for the service, `USER_PASSWORD_AUTH` over TLS
   from the service is acceptable too, because the password never leaves our
   own server-side code path.
2. Cognito returns one of:
   - tokens: go to step 3;
   - `NEW_PASSWORD_REQUIRED` (invited user): the UI shows **Choose your
     password**, then `POST /auth/challenge`;
   - `SOFTWARE_TOKEN_MFA` / `EMAIL_OTP`: the UI shows **Two-step
     verification**, then `POST /auth/challenge`;
   - `MFA_SETUP` (an admin without TOTP): the UI shows enrolment
     (`AssociateSoftwareToken` → `VerifySoftwareToken`).
   The challenge `Session` string is returned to the page and posted back as is
   (it is short-lived and single-use; it is not a credential on its own).
3. The service sets the refresh cookie (see below) and returns
   `{accessToken, expiresAt, user: {sub, email, role, scopes}}`. The page keeps
   the access token in a module variable, never in web storage.
4. On reload, or a minute before `expiresAt`, the page calls
   `POST /auth/refresh`. No valid cookie means signed out.

Errors are generic: "Email or password is incorrect" for every credential
failure. The pool already has `prevent_user_existence_errors = ENABLED`, and
**Forgot password** always answers "If the address has an account, a code is on
its way".

## Refresh tokens: storage and rotation

- Stored only in a cookie:
  `__Host-br_rt=<token>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<= 30 days`.
  `__Host-` forbids a `Domain` attribute, so the cookie is bound to the API
  host. (If the cookie must be scoped to `Path=/auth`, use the `__Secure-`
  prefix instead; `__Host-` requires `Path=/`.)
- **Rotation:** enable refresh-token rotation on the app client
  (`refresh_token_rotation { feature = "ENABLED", retry_grace_period_seconds = 10 }`,
  check the argument exists in the locked aws provider version before relying
  on it) and use
  `GetTokensFromRefreshToken`. Each refresh returns a new refresh token, and the
  service replaces the cookie. A reused old token outside the grace period
  fails, and the user signs in again.
- Lifetimes stay as today: access and ID tokens 60 minutes, refresh 30 days.
  Consider 7 days for admins.
- The ID token is not sent to the browser. The service reads the claims it needs
  and returns a minimal `user` object.

## CSRF protection

The refresh cookie is sent automatically, so only `/auth/*` endpoints can be
CSRF targets. The data API uses a bearer token from memory, which a cross-site
page cannot attach.

- `SameSite=Strict` on the cookie.
- Every `/auth/*` request must be `POST` with `Content-Type: application/json`
  and a custom header (`X-BR-CSRF: 1`). That forces a CORS preflight, which only
  the app origin passes.
- The service checks that `Origin` (or `Referer` if `Origin` is absent) is
  exactly `https://blanket-run.antiroot.tech` (plus the local dev origin in dev
  stages only), and rejects anything else with 403.
- CORS on the API: an allow-list of that origin, `credentials: true`, and no
  wildcard.

## Logout and revocation

- `POST /auth/logout`: calls Cognito `RevokeToken` with the refresh token from
  the cookie, which also invalidates the access tokens issued from it. It then
  clears the cookie (`Max-Age=0`) and returns 204. The page drops its in-memory
  token and goes to `/login`.
- **Sign out everywhere** (user setting) and **suspend user** (admin):
  `AdminUserGlobalSignOut`, and the user's DynamoDB status is set to
  `SUSPENDED`. The API checks that status on every request (see below), so a
  still-valid access token stops working immediately, not after 60 minutes.
- Password reset by an admin is also followed by a global sign-out.

## API authorization

Two layers, both server-side. Route guards in the UI only decide what to show.

1. **API Gateway HTTP API JWT authorizer** on every `/v1` route except the
   public access-request form. It checks the issuer (the pool), the `client_id`,
   the signature and expiry, and that `token_use = access`.
2. **In the handler**, for every request:
   - load `USER#<sub>`, and require `status = ACTIVE`;
   - map the Cognito group to a role (`admin` → platform admin,
     `centre_manager`, `shelter_manager`, `volunteer`; a new
     `operations_viewer` group gives read-only access);
   - check that the role may call the route;
   - check ownership for every shelter or centre id in the path **and** in the
     body (below);
   - validate the body with the shared schemas from `@blanketrun/domain`.

Denials return 403 with a generic message and are written to the audit log
(actor, route, target id, reason; no personal data).

## Shelter and centre ownership checks

Scopes are stored as items `USER#<sub> / SCOPE#SHELTER#<id>` and
`SCOPE#CENTRE#<id>`, and only an admin can write them.

| Action | Who may do it |
|---|---|
| Accept, edit or reject a shelter's demand | Admin, or a shelter manager with a scope for that shelter |
| Update a shelter's occupancy or stock count | Same |
| Confirm a delivery (PIN) | The volunteer who holds the reservation, at the shelter on the reservation |
| Log a donation, process intake, adjust stock | Admin, or a centre manager with a scope for that centre |
| Reserve stock | An active volunteer. The centre and shelter must exist and be active; the reservation is written under the volunteer's own `sub`, never one from the body |
| Approve a route change | Admin, or a manager scoped to an affected shelter or centre |
| Read the dashboard and map | Any active user; `operations_viewer` is read-only |

The check is "the id in the request is in the caller's scope set". It is never
"the caller says which shelter they manage". A request that names two
resources (for example a delivery from centre A to shelter B) must pass the
check for each one the caller acts on.

## MFA

- Pool MFA: `OPTIONAL`, with TOTP (software token) enabled. Email OTP is
  possible on the Essentials tier once email is sent through SES.
- **Admins must use TOTP.** The auth service refuses to finish an `admin`
  sign-in until TOTP is enrolled, and sends the user to enrolment
  (`MFA_SETUP`).
- Managers: TOTP recommended and offered at first sign-in. Volunteers: optional.
- Recovery: an admin resets a user's MFA (`AdminSetUserMFAPreference`), and the
  action is audited. No self-service MFA removal.

## Invitations and volunteer approval

No privileged role can be self-registered.

1. **First admin:** created once by hand with `AdminCreateUser` and added to
   the `admin` group. Documented in the runbook.
2. **Managers:** an admin invites them (`POST /v1/users/invite`). The service
   calls `AdminCreateUser` (temporary password, emailed by Cognito), adds the
   group, and writes `USER#sub` (status `INVITED`) plus its scope items in the
   same request. At first sign-in, `NEW_PASSWORD_REQUIRED` leads to
   **Choose your password**, and the status becomes `ACTIVE`. Invitations
   expire after 7 days (`temporary_password_validity_days`); an admin can
   resend.
3. **Volunteers:** the public **Request access** form (`POST /v1/requests`,
   rate-limited, with a CAPTCHA or proof-of-work) writes `REQUEST#id` with
   status `PENDING` and a 30-day TTL. **No Cognito user exists yet.** The UI
   shows "Thanks, your request is in". An admin approves the request, which
   runs the invitation flow with the `volunteer` group, or rejects it, which
   deletes the request.
4. **Suspension and offboarding:** status `SUSPENDED` plus a global sign-out.
   Deletion removes the Cognito user and anonymises `USER#` (keeping the audit
   trail).

This requires public self sign-up to be **switched off** on the pool
(`admin_create_user_config { allow_admin_create_user_only = true }`). See
[the infrastructure findings](../infra-findings.md).

## Abuse protection

- Cognito's built-in lockout after repeated failed sign-ins.
- API Gateway stage and route throttling, with a tighter limit on `/auth/*` and
  `/v1/requests`.
- WAF cannot attach to HTTP APIs. If needed, put CloudFront and WAF in front of
  the API later. Cognito threat protection needs the Plus tier, which is a cost
  decision.

## Logging

- Structured JSON logs with a request id.
- Never log passwords, tokens, MFA codes, shelter PINs, cookies or the
  `Authorization` header.
- The audit log records actor `sub`, action, target id and outcome, with no
  personal data.

## Frontend changes when sign-in is switched on (later PR)

- `AUTH_ENABLED` becomes true in a reviewed change, together with the backend.
- An in-memory token holder with a single-flight refresh, and a `fetch` wrapper
  that adds the bearer token and retries once after a refresh on 401.
- Route guards and role-aware navigation (cosmetic; the API enforces).
- The sample-data mode stays available as a public demo, clearly labelled.

## Test plan for the implementation PR

- Unit tests: the role → route matrix, scope checks for every write route
  (including body ids), and CSRF origin and header checks.
- Integration tests against a test pool: sign-in, new password, MFA setup and
  sign-in, refresh rotation (an old token is rejected after the grace period),
  logout revokes, a suspended user is rejected with a still-valid token.
- Checks that no token appears in `localStorage`, `sessionStorage`,
  `document.cookie` or logs.
