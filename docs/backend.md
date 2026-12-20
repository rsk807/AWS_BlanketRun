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
| GET | `/v1/shelters` | With `capacity`, `district` (null until recorded), `active`, and tonight's `demand` (suggested, approved, outstanding) when the hourly run has produced it |
| PUT | `/v1/shelters/{id}/profile` | Shelter manager (own shelter) or admin: `capacity` (1–5000 or null), `district`, `active`; `expectedVersion`; 409 on a stale version |
| POST | `/v1/shelters` | Admin. Latitude and longitude are required (demand needs them) |
| GET | `/v1/shelters/{id}/needs/{yyyy-mm-dd}` | The suggestion for that night, with history |
| PUT | `/v1/shelters/{id}/counts` | `expectedVersion`; 409 on a stale version; triggers recalculation |
| PUT | `/v1/shelters/{id}/pin` | Handover PIN, stored as a salted scrypt hash (`src/security/pin.ts`). See "Handover PINs" below |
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
| POST | `/v1/reservations/{id}/cancel`, `/collect`, `/deliver` | `deliver` needs the shelter PIN; 429 after too many wrong PINs |
| GET | `/v1/volunteers?limit=&cursor=` | Volunteers see only themselves. Managers and viewers see ACTIVE and INVITED volunteers; admins also SUSPENDED. Display name (first name, last initial), status and active runs; never email or full name. Paged |
| GET | `/v1/vehicles?limit=&cursor=` | Every signed-in role. Status, capacity, free slots, home centre and active assignments. `position` is always null: there is no tracking source. Paged |
| POST | `/v1/vehicles` | Admin: `vehicleId`, `label`, `capacitySlots`, `homeCentreId?` |
| PATCH | `/v1/vehicles/{id}` | Admin or the home centre's manager: `status` (`AVAILABLE` or `OUT_OF_SERVICE`) with `expectedVersion` |
| GET | `/v1/config/realtime` | Where the browser subscribes for live updates (AppSync Events hosts and channel) |
| GET | `/v1/audit`, `/v1/audit/{day}?limit=&cursor=` | Admin. `day` is a UTC date, not in the future and within the 400-day retention (else 400). Each entry is only `at, action, actor (sub), target, ref, detail`; no table keys, TTL, emails, PINs or tokens. Paged, newest first |
| GET / PUT | `/v1/config/demand-policy` | PUT is admin only and validated (`validatePolicy`) |
| GET / POST / PATCH | `/v1/users`, `/v1/users/{sub}` | Admin: list (each user carries `version`), invite, suspend or reactivate, change places. Places must exist; a shelter manager keeps ≥1 shelter and no centres, a centre manager ≥1 centre and no shelters, other roles none. Optional `expectedVersion` (409 when stale). Audited as `user.update` with the previous and new places |
| GET / POST | `/v1/access-requests`, `/{id}/approve`, `/{id}/reject` | Admin |

Errors are JSON `{error}` with 400, 401, 403, 404, 409, 429 or 500. A 500
never includes internal details. Paged routes return `nextCursor` (null on the
last page); a cursor is opaque and checked before use.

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
  available 1, held 9. A closed shelter or an out-of-service van refuses the
  claim. If the transaction keeps conflicting after three tries the answer is
  409 `BUSY_RETRY`: nothing was written and the same `requestId` can be retried.
- **Idempotency.** `requestId` / `intakeId` is the key. A retry with the same
  content gets 200 and the original result; a request reusing the id with
  different content (another centre, shelter, item or van) gets 409
  `REQUEST_ID_IN_USE`.
- **Holds expire reliably.** A hold lasts 15 minutes. The every-minute sweeper
  pages through gsi1 (`HOLD#HELD`, `expiresAt <= now`) until no expired hold is
  left or its time budget runs out. **DynamoDB TTL is not used for this**,
  because it deletes lazily. Each release is conditional (`status = HELD AND
  quantity = q AND expiresAt <= now`), so a cancel, an expiry and a second
  sweeper racing return the stock **exactly once**. A pickup after expiry is
  refused.
- **Stale copies can't create stock.** The sweeper reads holds from an
  eventually consistent index, and a confirmed route change can reduce a hold
  in between. Release, collect and deliver are therefore also conditional on
  the hold's quantity; on a mismatch the hold is re-read (strongly consistent)
  and the transition retried with the real quantity. (Before this, a release
  from a stale copy returned the old, larger quantity.)
- **No locks on stock.** Stock and reservation writes rely on conditions and
  transactions only, which hold under any concurrency. A lock would add
  nothing but would serialise unrelated centres.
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
- **Hourly run:** see "Scheduled jobs" below. Each shelter is handled on its
  own, so one failure doesn't stop the rest. The forecast is fetched once per
  location, and a stored forecast younger than 50 minutes is reused, so a
  retry makes no new Open-Meteo calls. A shelter with valid coordinates but no
  forecast (Open-Meteo down and nothing stored) is recorded as `NO_FORECAST`
  and makes the run PARTIAL, so it is retried rather than reported as done.
- **Suggestions, not orders:** a shelter manager accepts, edits or rejects each
  item. Every change is revisioned and kept in the history. The dashboard
  shows suggested, approved, reserved, inbound and uncovered quantities
  separately.
- **Cold-wave campaign:** when a shelter's forecast night minimum is at or below
  the policy threshold (default 8 °C) within the horizon (default 72 hours), the
  run flags a campaign and publishes one alert per night to the
  `blanketrun-ops-alerts` topic, headed "COLD WAVE EXPECTED IN N HOURS", where
  N is the real lead time (48 when the cold night is two days out), with
  projected extra demand and the forecast's age. The alert is marked sent only
  after SNS accepted it, so a failed send is retried (at least once; it can
  repeat once if recording the send fails).

## Scheduled jobs and lease locks (`src/store/lease-lock.ts`)

Two jobs must not run twice at once, and use a lease lock in the main table
(`LOCK#<name>` / `LOCK`: `owner`, `expiresAt`, `fence`):

| Lock | Job | Lease | Why |
|---|---|---|---|
| `cold-wave-demand` | `cold-wave-scheduled` (hourly) | 60 s, renewed every 20 s | One run per hour writes suggestions and alerts; two would double Open-Meteo calls and race on the alert |
| `reservation-cleanup` | `release-expired-holds` (every minute) | 30 s, renewed | Stops two sweeps doing the same work. Correctness does not depend on it: each release is conditional |

How the lock works:

- **Acquire** is one conditional write, `attribute_not_exists(pk) OR expiresAt < :now`,
  that also increments `fence`. TTL is never relied on to free a lock.
- **Renew** and **release** are conditional on `owner` and `fence`. Release
  clears the owner instead of deleting the item, so the fence never goes back
  down, and a worker that lost its lease can never release a newer holder's lock.
- **Fencing.** Every write the cold-wave run makes (need records, forecast
  summaries, run records, the alert marker) is a transaction whose first item
  is a `ConditionCheck` on the lock: `owner = me AND fence = mine AND expiresAt > now`.
  A worker that paused past its lease cannot commit anything, even if it never
  noticed. A random owner id alone would not give this.
- **Liveness.** `withLock` renews in the background. A renewal that finds
  another owner aborts the job's signal at once; the job checks `held()`
  before each unit of work and stops starting new work 5 s before its local
  deadline and 20 s before the Lambda timeout. Renewal and release are
  serialised, so a late renewal can never revive a released lease.
- **Retries.** Acquisition retries are bounded with jittered exponential
  backoff. The scheduled jobs use none: a busy lock means another run is
  already working.
- **Clocks.** `expiresAt` is written from one Lambda's clock and compared on
  another's. Lambda hosts are NTP-synchronised (skew well under a second),
  and the margins above are several seconds.

Cold-wave run records (`RUN#cold-wave` / `<UTC hour>`, kept 7 days): `status`
(`RUNNING`, `SUCCEEDED`, `PARTIAL`, `FAILED`), `attempts`, `summary` and up to
20 `failures` (shelter id and error name, nothing personal).

- Only a `SUCCEEDED` hour makes a repeat delivery a no-op. A `RUNNING` (crashed),
  `PARTIAL` or `FAILED` hour runs again.
- Incomplete work is recorded first, then thrown (`ColdWaveIncompleteError`),
  so the invocation fails visibly and Lambda's async retry (2 attempts) runs
  it again. The `blanketrun-cold-wave-scheduled-errors` alarm fires.
- `{ "force": true }` reruns an hour that already succeeded.

The sweeper isolates failures per hold, logs each by request id and, after
the sweep, fails the invocation if any release failed (alarm
`blanketrun-release-expired-holds-errors`). The hold stays `HELD` and in the
index, so the next minute tries again.

## Handover PINs (`src/security/pin.ts`)

- scrypt with N=2^17, r=8, p=1 (OWASP's minimum for scrypt), a random 16-byte
  salt per PIN and a constant-time comparison. Argon2id would be preferred,
  but Node 22 (the Lambda runtime) has no built-in Argon2 and a native module
  would need an arm64 build.
- Legacy SHA-256 hashes still verify and are replaced with scrypt on the next
  correct handover (conditional on the hash not having changed meanwhile).
- Wrong PINs: 5 in 15 minutes locks that caller out of that shelter's
  handovers for 15 minutes; 20 from everyone together locks the shelter for 15
  minutes. A locked-out caller is refused before the PIN is checked.
- A 4–8 digit PIN has little entropy: with a copy of the table it can still be
  brute-forced offline, slowly. The online limits are the main protection, and
  the PIN only confirms a handover of stock already reserved.
- PINs and hashes are never logged or returned.

## Live updates (`src/realtime`, `src/handlers/events-publisher.ts`)

DynamoDB stream → `blanketrun-events-publisher` → AppSync Events namespace
`village` → browsers.

- **Only committed writes.** The stream carries what DynamoDB committed, so an
  event is never published for a failed operation. The stream is the outbox.
- **Channels:** `/village/shelters`, `/village/demand`, `/village/centres`,
  `/village/inventory`, `/village/reservations`, `/village/vehicles`,
  `/village/volunteers`. Each event is `{ type, id, at, data }` with a stable id.
- **Nothing personal.** Fields are allowlisted: counts, statuses and ids of
  shelters, centres, reservations and vans. No names, emails, PIN hashes,
  donor references, actors or volunteer ids; a volunteer change is a bare
  `volunteers.changed` and clients re-read `/v1/volunteers` with their scope.
  History, locks, run records, sessions, intake batches and access requests
  are never published.
- **No silent loss.** On a failed publish the handler reports that record;
  Lambda retries from it (bisecting the batch) up to 10 times or an hour, then
  writes the batch details to `blanketrun-events-dlq` (alarmed). Events can
  repeat after a retry, so clients treat them as "this changed" hints.
- Browsers subscribe with their Cognito token. Any signed-in user can
  subscribe to the namespace; the payloads are limited to data every role can
  read through the API.

## Known gaps

- **Invitation is two systems.** `POST /v1/users` creates the Cognito user,
  then the DynamoDB records. If the second step fails, the new Cognito user is
  deleted and the API answers 503; a failed approval also puts the request
  back in the queue. Only if that delete itself fails (logged as
  `user.invite_rollback_failed`, with the sub) does an admin need to remove
  the account by hand.
- A place change applies to the API from the manager's next request (scopes
  are read from the table every time). The manager's open screen keeps
  showing its old edit controls until they reload or their session refreshes
  (at most 15 minutes); the API refuses anything outside the new scope.
- Signed in, the web app reads every module from the API and never shows the
  demonstration dataset, not even after an error. Signed out, it shows the
  labelled demonstration, which runs in the browser and calls no API. See
  [web.md](web.md).
- Automated tests run against the in-memory DynamoDB (`test/fake-dynamo.ts`),
  not DynamoDB itself. The fake implements the conditions and transactions
  used here, but not throttling, index propagation delay or item-size limits.
  The live-update publisher's signing is tested against the SigV4 library;
  the AppSync Events endpoint itself has not been called from these tests.
- A suspended user's access token stays valid for AppSync subscriptions until
  it expires (up to 15 minutes); the data API refuses them at once.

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

_Superseded in part by the routes above: `/v1/volunteers`, `/v1/vehicles`,
shelter capacity and district, and live updates now exist in the API. The web
app does not use them yet._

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
