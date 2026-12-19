# Backend: API, data model and guarantees

`apps/api` holds four Lambda handlers, built by `bun run build` into
`apps/api/dist`:

| Handler | Trigger | What it does |
|---|---|---|
| `http-api.cjs` | HTTP API `/v1/*`, JWT authorizer | The data API (below) |
| `auth-api.cjs` | HTTP API `/auth/*`, no authorizer | Sign-in, sessions, recovery, access requests ([auth design](security/auth-design.md)) |
| `cold-wave-scheduled.cjs` | EventBridge Scheduler, hourly | Forecasts and demand suggestions for every shelter |
| `release-expired-holds.cjs` | EventBridge Scheduler, every minute | Returns expired 15-minute holds to stock |

Each bundle is CommonJS with its dependencies, including the AWS SDK,
built in, so it does not depend on the SDK version in the Lambda runtime.
The build also writes `dist/lambda/<name>/index.js` (handler `index.handler`),
the layout the Lambda Node.js runtime documents. `bun run smoke` copies each
one into an empty directory, loads it in plain Node and checks two requests
that are refused before any AWS call.

**Nothing is deployed by this PR.** The infrastructure is a separate PR.

## Environment

| Variable | Used by | Notes |
|---|---|---|
| `TABLE_NAME` | all | The existing `blanketrun` table |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | http-api, auth-api | The confidential `bff` client |
| `COGNITO_CLIENT_SECRET` | http-api, auth-api | From Terraform. Never logged or returned |
| `ALLOWED_ORIGINS` | auth-api | Comma-separated exact origins, e.g. `https://blanket-run.antiroot.tech` |
| `SESSION_DAYS` | auth-api | 1–30, default 7 |
| `ALERT_TOPIC_ARN` | cold-wave | Optional SNS topic. Unset means no alerts are sent |
| `FORECAST_REUSE_MINUTES`, `OPEN_METEO_TIMEOUT_MS` | cold-wave | Defaults 50 and 8000 |

A missing required variable fails at start-up; nothing falls back to a default
table or pool.

## Data API (`src/http/router.ts`)

Who may call each route: see the matrix in the [auth design](security/auth-design.md).
Every write checks `can()` with ids from the path or the stored record.

| Method | Path | Notes |
|---|---|---|
| GET | `/v1/me` | The caller's profile, role and scopes |
| GET | `/v1/summary` | Demand against supply for every shelter and centre (`computeSupplyGap`, the same function the web app uses), plus critical shelters and forecast times |
| GET | `/v1/shelters` | |
| POST | `/v1/shelters` | Admin. Latitude and longitude are required (demand needs them) |
| GET | `/v1/shelters/{id}/needs/{yyyy-mm-dd}` | The suggestion for that night, with history |
| PUT | `/v1/shelters/{id}/counts` | `expectedVersion`; 409 on a stale version; triggers recalculation |
| PUT | `/v1/shelters/{id}/pin` | Handover PIN; only a SHA-256 hash (keyed by shelter id) is stored. A 4–8 digit PIN is guessable offline from that hash, so the PIN is a handover check, not a secret |
| POST | `/v1/shelters/{id}/needs/{day}/decision` | `accept`, `reject` or `edit` with a quantity, plus `expectedRevision`; 409 on conflict; the actor is recorded in the history |
| POST | `/v1/shelters/{id}/needs/{day}/change-plan` | Read-only proposal for stock already allocated when demand changes |
| POST | `/v1/route-changes` | Confirms a plan: reduces holds still at the centre; stock on the road waits for the volunteer to acknowledge (`AWAITING_VOLUNTEER`) and is **never re-pointed silently** |
| GET | `/v1/centres` | With stock lines |
| POST | `/v1/centres` | Admin |
| GET | `/v1/centres/{id}/intake`, `/movements` | |
| POST | `/v1/centres/{id}/donations` | `intakeId` is the idempotency key. Adds **no** stock |
| POST | `/v1/centres/{id}/intake/{intakeId}/process` | `accepted + rejected = quantity`; a reason is required for rejections; accepted units become available |
| GET | `/v1/reservations/mine` | |
| POST | `/v1/reservations` | Claim: `requestId` is the idempotency key; written under the caller's own `sub` |
| POST | `/v1/reservations/{id}/cancel`, `/collect`, `/deliver` | `deliver` needs the shelter PIN |
| GET | `/v1/audit`, `/v1/audit/{day}` | Admin |
| GET / PUT | `/v1/config/demand-policy` | PUT is admin only and validated (`validatePolicy`) |
| GET / POST / PATCH | `/v1/users`, `/v1/users/{sub}` | Admin: list, invite, suspend or reactivate, change scopes |
| GET / POST | `/v1/access-requests`, `/{id}/approve`, `/{id}/reject` | Admin |

Errors are JSON `{error}` with 400, 401, 403, 404, 409 or 500. A 500 never
includes internal details.

## Single-table design

Table `blanketrun` (pk, sk, gsi1 on gsi1pk/gsi1sk), already in `infra/dynamodb.tf`.

| pk | sk | What | gsi1 |
|---|---|---|---|
| `USER#sub` | `PROFILE` | role, status, email, name | `USERS` |
| `USER#sub` | `SCOPE#SHELTER#id` / `SCOPE#CENTRE#id` | ownership, written only by admins | |
| `REQUEST#id` | `REQUEST` | volunteer access request, 30-day TTL | `REQUEST#PENDING` while pending |
| `SESSION#sha256(id)` | `SESSION` | sub, refresh token, expiry, TTL | |
| `MFASETUP#sha256(id)` | `PENDING` | admin TOTP enrolment, 10 minutes | |
| `SHELTER#id` | `PROFILE` | occupancy, stock, inbound counters, PIN hash, version | `SHELTERS` |
| `SHELTER#id` | `NEED#day` | demand suggestion, decisions and history (revisioned) | |
| `SHELTER#id` | `ALLOC#requestId` | active reservation pointer | |
| `CENTRE#id` | `PROFILE` | name, optional location, active | `CENTRES` |
| `CENTRE#id` | `ITEM#type` | `available`, `held`, `collected`, `delivered`, `version` | |
| `CENTRE#id` | `INTAKE#id` | donation batch | `INTAKE#PENDING` while pending |
| `CENTRE#id` | `MOVE#iso#ref#kind` | inventory movement, 400-day TTL | |
| `RES#requestId` | `RES` | reservation | `HOLD#HELD` / `expiresAt` while held |
| `VOLRES#sub` | `RES#requestId` | a volunteer's reservations | |
| `AUDIT#day` | `iso#ref#action` | audit record, 400-day TTL | |
| `CONFIG#demand-policy` | `CURRENT` | the demand policy | |
| `FORECAST#lat,lng` | `HOURLY` | cached Open-Meteo response | |
| `RUN#job` | hour bucket | run lock | |
| `ROUTECHANGE#id` | `PROPOSAL` | confirmed change awaiting the volunteer | |
| `VEHICLE#id` | `PROFILE` | `freeSlots` | |

There are no table scans: every list is a key or gsi1 query.

## Inventory guarantees

Tested in `test/concurrency.test.ts` and `test/http.test.ts` against an
in-memory DynamoDB that implements condition expressions and all-or-nothing
transactions (`test/fake-dynamo.ts`).

- **No overselling.** A claim is one `TransactWriteItems`: stock
  `available >= q`, reservation `attribute_not_exists`, shelter inbound
  counter, van `freeSlots >= n`, allocation pointer, movement and audit. If any
  condition fails, nothing is written. Test: 20 volunteers racing for 10
  blankets in threes, exactly 3 win and 17 get 409, and stock ends at
  available 1, held 9.
- **Idempotency.** `requestId` / `intakeId` is the key. A retry gets 200 and the
  original result; a different request reusing the id gets 409
  `REQUEST_ID_IN_USE`.
- **Holds expire reliably.** A hold lasts 15 minutes. The every-minute sweeper
  releases holds through gsi1 (`HOLD#HELD`, `expiresAt <= now`). **DynamoDB TTL
  is not used for this**, because it deletes lazily. Each release is
  conditional (`status = HELD AND expiresAt <= now`), so a cancel, an expiry
  and a second sweeper racing return the stock **exactly once**. A pickup after
  expiry is refused.
- **Intake counted once.** Processing a batch is conditional on `PENDING`; two
  concurrent clicks give one 200 and one 409.
- **Optimistic locking** on shelter counts (`version`) and need decisions
  (`revision`), with 409 on conflict.
- **History.** Every stock change writes a movement and an audit record in the
  same transaction.

Reservation lifecycle, mapped to the product terms:

| Product term | Stored as |
|---|---|
| Requested | Demand approved by the shelter manager (`NEED#day`) |
| Reserved | `HELD` |
| Picked up | `COLLECTED` |
| Delivered | `DELIVERED` (needs the shelter PIN) |
| Cancelled | `CANCELLED` |
| Expired | `RELEASED` with `releaseReason = EXPIRED` |

## Demand engine (`packages/domain`, `src/cold-wave/run.ts`)

- **Forecast:** Open-Meteo, server-side only, no key. At most one request per
  shelter location per hour, with responses reused for 50 minutes. The
  forecast time is stored and shown; a stale forecast is labelled, never
  hidden.
- **Policy** (stored in `CONFIG#demand-policy`, editable by an admin, validated):

  | Night minimum | Per person |
  |---|---|
  | above 15 °C | 1 blanket |
  | 8–15 °C | 2 blankets |
  | below 8 °C | 2 blankets + 1 jacket |

  `target = occupancy × perPerson` and `additional = max(0, target − existing)`.
- **Hourly run:** a run lock per hour bucket makes repeat deliveries no-ops.
  Each shelter is handled on its own, so one failure doesn't stop the rest.
  The forecast is fetched once per location.
- **Suggestions, not orders:** a shelter manager accepts, edits or rejects each
  item. Every change is revisioned and kept in the history. The dashboard
  shows suggested, approved, reserved, inbound and uncovered quantities
  separately.
- **Cold-wave campaign:** when a shelter's forecast night minimum is at or below
  the policy threshold (default 8 °C) within the horizon (default 72 hours), the
  run flags a campaign. If `ALERT_TOPIC_ARN` is set, it publishes one alert per
  night, headed "COLD WAVE EXPECTED IN N HOURS", where N is the real lead time
  (48 when the cold night is two days out), with projected extra demand and
  the forecast's age.

## Known gaps

- **Invitation is two systems.** `POST /v1/users` creates the Cognito user,
  then the DynamoDB record. If the second step fails, the Cognito user exists
  without a profile and is refused at sign-in ("not set up yet"). An admin
  must delete it by hand. Approving an access request marks it APPROVED before
  inviting, so a failed invitation leaves it approved with no user. Both need
  a retryable reconciliation step.
- `setScopes` replaces a user's scopes with a delete followed by puts, so two
  admins editing one user at once can interleave. It is low risk (admins
  only) and not stock-related.
- The sweeper releases at most 100 expired holds per run, oldest first. A
  larger backlog drains over the following minutes. Until then, those holds
  can't be collected (collection checks expiry), but their stock isn't
  available to new claims either.
- The web pages still show labelled sample data. Only sign-in is wired to the
  API in this PR, and only when the build enables it.

## First deployment runbook (after the infra PR is merged)

1. Check that the outputs exist: `api_endpoint`, `cognito_bff_client_id`.
2. Create the first admin by hand (with the `BlanketRun` profile):
   `aws cognito-idp admin-create-user --user-pool-id <pool> --username <email> --user-attributes Name=email,Value=<email> Name=email_verified,Value=true`,
   then `admin-add-user-to-group --group-name admin`, then put
   `USER#<sub>/PROFILE` with `role = PLATFORM_ADMIN` and `status = INVITED`, and
   gsi1pk `USERS`. The admin enrols TOTP at first sign-in.
3. Register centres and shelters through the API.
4. Turn on the API custom domain (see the infra PR), then set the GitHub
   repository variables `VITE_AUTH_MODE=cognito` and
   `VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech` and re-run the
   `deploy-web` workflow.

## Village entities

Signed in and active, the web app reads `GET /v1/centres` and
`GET /v1/shelters` every minute while the tab is visible (and at once when it
becomes visible) and draws them in the 3D village
(`apps/web/src/services/live-sync.ts`, `src/lib/live-entities.ts`). What the
API does not provide yet, and therefore isn't shown:

- **Volunteers and vans.** There is no volunteer or vehicle feed. `GET
  /v1/users` is admin-only, carries emails rather than display names, and has
  no availability, assignment or location. A `GET /v1/volunteers` returning
  `{ id, displayName, status, availability, assignedReservationId? }` for
  roles allowed to see them (and no contact details) would let the village
  draw them. No route creates `VEHICLE#` items either.
- **Shelter capacity and district.** `ShelterProfile` has occupancy but no
  capacity, and `district` is stored but not returned.
- **Live updates.** The AppSync Events API is deployed but nothing publishes
  to it, so the village polls instead.
