# Launch runbook

How Blanket Run is built, deployed, operated and checked. Facts were read from
the live AWS account (ap-south-1) and the live site on 2026-12-20.
Anything marked **not verified** or **estimate** must be checked before you
rely on it.

## 1. Status at a glance

| Area | State (2026-12-20) |
|---|---|
| Website `https://blanket-run.antiroot.tech` | Live, production build. Signed out: the labelled interactive demonstration, run in the browser. Signed in: live data only. Amplify app `dgmviu4uj7pwb`, deployed by CI from `main` |
| API `https://api.blanket-run.antiroot.tech` | Live. HTTP API `4tsj5umbj2` behind the custom domain; certificate valid to 2027-07-06 |
| Sign-in | Cognito pool `ap-south-1_tCO8qvMoV`; access and ID tokens 15 minutes, refresh 30 days; TOTP required for admins |
| Data | DynamoDB `blanketrun`, on demand, deletion protection, point-in-time recovery (35 days) |
| Scheduled jobs | Hold sweeper every minute; cold-wave demand run hourly at :05 IST. Both enabled; recent cold-wave runs `SUCCEEDED` |
| Alarms | 10 CloudWatch alarms, all `OK`, all sending to SNS `blanketrun-ops-alerts` |
| Alert subscribers | 3 email subscriptions, all confirmed (checked 2026-12-20) |
| Budget | `blanketrun-monthly`, $60/month without credits; $0.008 actual this month |
| Lambda concurrency | 10 (account default), acceptable for the current scale with the browser's request safeguards. Increase to 1,000 requested; AWS case 179776781700100 is open, **not approved**. See section 10 |
| Test data | E2E run `ae39ad15` cleaned up on 2026-12-20: 7 Cognito users and 143 records deleted; its 189 audit entries kept |

## 2. Architecture

```
Browser (static site on Amplify CDN)
  ├─ /auth/*  ──▶ API Gateway HTTP API ──▶ auth-api Lambda ──▶ Cognito (BFF: refresh token in an httpOnly cookie,
  │                                                                   access token in memory only)
  ├─ /v1/*    ──▶ API Gateway HTTP API (JWT authorizer) ──▶ http-api Lambda ──▶ DynamoDB (single table)
  └─ live updates ◀── AppSync Events ◀── events-publisher Lambda ◀── DynamoDB stream (ids and counts only)
EventBridge Scheduler ──▶ release-expired-holds (every minute), cold-wave-scheduled (hourly, :05 IST) ──▶ DynamoDB
CloudWatch alarms ──▶ SNS blanketrun-ops-alerts ──▶ email
```

Five Lambda functions (Node.js 22, arm64): `http-api` and `auth-api` (512 MB),
`cold-wave-scheduled` (512 MB), `events-publisher` and
`release-expired-holds` (256 MB). Details: [backend.md](backend.md),
[web.md](web.md), [security/auth-design.md](security/auth-design.md).

**Deployment flow.** Every change is a pull request to `main`.
1. CI on the PR: `check` (format, lint, typecheck, tests, build) and, when
   `infra/` or Lambda code changes, `plan` (OpenTofu plan, read-only).
2. Merge only when every check has completed and passed. Zero checks or
   pending checks are not a pass.
3. On `main`: the `infra` workflow applies OpenTofu (infrastructure and Lambda
   code) through its GitHub OIDC role; `deploy-web` builds the site with the
   repository variables `VITE_AUTH_MODE=cognito` and
   `VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech` and publishes it
   to Amplify through the `blanketrun-gha-deploy-web` role. Without both
   variables it publishes nothing (sample builds never reach production).
4. Nobody runs `tofu apply` by hand. State is shared with the rest of the team; never run
   two applies at once (CI serialises them).

## 3. Roles and permissions

The API decides every permission (`apps/api/src/http/permissions.ts`); the
screens only hide what a role can't do. A manager's places are read from the
table on every request, so changes apply at once.

| Role | Can | Can't |
|---|---|---|
| Platform admin | Everything below; invite people, approve or reject access requests, suspend and reactivate, change a manager's places, register centres, shelters and vans, change a van's status, read the audit log | — |
| Collection centre manager | Record donations and intake checks at **their** centres; take **their home centre's** vans out of service and back | Other centres; accounts; audit log |
| Shelter manager | Update occupancy and stock, set the handover PIN, accept or change tonight's demand for **their** shelters | Other shelters; accounts; audit log |
| Volunteer | Claim stock for a shelter, collect, deliver with the shelter's PIN, cancel their own holds | Other volunteers' runs; any admin or manager action |
| Operations viewer | Read dashboards | Any write (each is refused) |

Signed-out visitors see the interactive demonstration (illustrative data that runs in the browser and never calls the API); `/admin` is never shown to them, and every API route still requires sign-in.

## 4. The first administrator

The real admin account (its address is `ADMIN_EMAIL` below) exists in Cognito with a
`PLATFORM_ADMIN` profile. Until its first sign-in Cognito holds it in
`FORCE_CHANGE_PASSWORD`; check with
`aws cognito-idp admin-get-user --profile BlanketRun --region ap-south-1 --user-pool-id ap-south-1_tCO8qvMoV --username "$ADMIN_EMAIL" --query UserStatus`.

1. Find Cognito's invitation email ("Your temporary password", from
   `no-reply@verificationemail.com`). If it has expired (7 days) or is lost,
   an engineer resends it:
   `aws cognito-idp admin-create-user --profile BlanketRun --region ap-south-1 --user-pool-id ap-south-1_tCO8qvMoV --username "$ADMIN_EMAIL" --message-action RESEND`.
2. On a trusted device, open `https://blanket-run.antiroot.tech/login`, sign
   in with the temporary password and choose a new one. The pool asks for at
   least 8 characters with a lower-case letter and a number; use a long one
   from a password manager.
3. Enrol TOTP when asked: scan the QR code with an authenticator app, enter
   the code. Keep the authenticator's own backup (or a second enrolled
   device). Losing it means an engineer must reset MFA in Cognito.
4. Never share the account. Each additional admin gets their own invitation
   (`POST /v1/users` with role `PLATFORM_ADMIN`, or the admin screen) and
   enrols their own TOTP. Keep at least two admins so one can recover the
   other.

## 5. Loading real data

Everything goes through the admin screens or the API, so every change is
audited. Don't write to DynamoDB by hand. Nothing below should be invented:
each value comes from the organisation running the operation.

| What | Who enters it | How | Notes |
|---|---|---|---|
| Collection centres | Admin | `POST /v1/centres` (admin screen) | Id, name, address, map position if known |
| Shelters | Admin | `POST /v1/shelters` | Id, name, district, capacity, position. Without a position the cold-wave run can't forecast for it |
| Vans | Admin | Administration → Register a van | Label, capacity slots, home centre. Vans have no GPS tracking |
| Centre managers | Admin | `POST /v1/users`, role `COLLECTION_CENTRE_MANAGER`, `centreIds` | Invitation email; they set a password at first sign-in |
| Shelter managers | Admin | `POST /v1/users`, role `SHELTER_MANAGER`, `shelterIds` | Then set the shelter's handover PIN (`PUT /v1/shelters/{id}/pin`) |
| Volunteers | Volunteer, then admin | Access request on the sign-in page, admin approves | One pending request per email; 5 requests per IP per hour |
| Operations viewers | Admin | `POST /v1/users`, role `OPERATIONS_VIEWER` | Read only |
| Opening stock | Centre manager | Donation, then intake check (`/donations`, `/intake/{id}/process`) | Only checked stock becomes available |
| Shelter occupancy and stock on hand | Shelter manager | `PUT /v1/shelters/{id}/counts` | Drives tomorrow's demand; update it daily |

Order: centres and shelters, then vans, then managers, then volunteers,
then stock and counts. The next hourly cold-wave run after a shelter has a
position and an occupancy produces its first demand suggestion.


### Account flows

| Flow | How it works | Verified live in a browser (2026-12-20) |
|---|---|---|
| Invitation | Admin → Administration → Invite a person. Cognito emails a temporary password (7 days); first sign-in asks for a new password; admins then enrol TOTP | Invitation created (status Invited). **Accepting it was not tested**: it needs the invited inbox |
| Volunteer sign-up | Sign-in page → Create an account → I want to volunteer. Creates an access request only; nothing in Cognito until an admin approves (approval sends an invitation) | Request sent (202), shown to the admin, rejected |
| Sign-in and TOTP | Password, then a 6-digit code for admins | All six test accounts; a wrong code is refused |
| TOTP enrolment | First admin sign-in shows a QR code and setup key | Covered by the API end-to-end test, **not by a browser** (needs a new admin's temporary password) |
| Password reset | Forgot password? → code by email → new password. Same answer whether or not the address exists; 10 requests per network per hour | Code requested (200); a wrong code is refused and the old password still works. **Completing a reset was not tested** (needs the inbox) |
| Session refresh | Refresh token in an httpOnly cookie; the access token (15 min) is renewed silently | Session older than 15 minutes kept working (see section 9) |
| Sign-out | Ends the Cognito session and clears the cookie | Verified; after reload the session is gone |
| Suspension | The next API call is refused and the browser signs out | Verified |

Recovery: a user who loses their TOTP device needs an engineer to reset MFA in
Cognito (`admin-set-user-mfa-preference`), then enrols again. Keep two admins.

## 6. Operations workflows

**Donation to delivery.**
1. Centre manager records a donation (Inventory). It adds **no** stock yet.
2. They record the intake check: accepted + rejected = quantity, with a
   reason for rejections. Accepted units become available.
3. A volunteer claims stock for a shelter. The claim is a hold for 15 minutes;
   the hold sweeper releases unclaimed holds every minute.
4. The volunteer collects at the centre, then delivers. Delivery needs the
   shelter's handover PIN; repeated wrong PINs lock delivery out for a while.
   The shelter's stock rises.
5. Every step is idempotent (retries don't double-count) and audited.

**Shelters.** Managers update occupancy and stock on hand daily (versioned:
a stale screen gets "changed by someone else" instead of overwriting) and set
the handover PIN, which they give to volunteers in person.

**Vans.** Admins (Administration → Vans) and the home centre's manager can take
a van out of service, with a confirmation, and return it. New runs can't
choose an out-of-service van; runs already on it carry on. Each change is
versioned and audited. There is **no GPS**: positions are never shown.

**Manager places.** Administration → People → Change places. Pick shelters (or
centres), review what's added and removed, confirm. A manager keeps at least
one place; to remove all access, suspend the account. The manager's open
screen updates its controls after a reload or within 15 minutes; the API
enforces the new scope immediately.

**Audit log.** Activity → Audit log (admins only): any UTC day in the last
400 days, filters by kind, 50 at a time with Load more. Shows who, what and
which place by name, plus operational details. Emails, PIN hashes and tokens
are never stored in audit entries or shown.

**Weather-driven demand.** Every hour at :05 IST the cold-wave job reads the
forecast for each shelter with a position and occupancy, and writes tonight's
suggested quantity. The shelter manager accepts, edits or rejects it on
Shelters & Demand ("Awaiting review" until then). If demand changes after
stock is on the road, a confirmed route change reduces holds still at the
centre, and the volunteer must acknowledge anything already collected; nothing
is re-pointed silently. Between 00:00 and 08:00 the run still targets the
night in progress (an open decision, section 16).

## 7. API security and reliability

- **Authorisation:** JWT authorizer on `/v1`, then `can()` with ids from the
  path or stored record, for every write. Hidden buttons are never the guard.
- **Browser protections:** `/auth` requires the `x-br-csrf: 1` header and an
  allowed `Origin` (403 otherwise); CORS allows only the site. No tokens in
  localStorage or sessionStorage.
- **Input:** validated on the server (400 with a plain message); assignment
  ids must exist and fit the role.
- **Concurrency:** versioned writes (`expectedVersion`, 409 when stale) for
  shelters, vans and account places; transactional stock moves; idempotency
  keys for donations and claims.
- **Rate limits:** API stage 25 requests/s (burst 50); `/auth` 5/s (burst 10);
  sign-in 90 per network per 15 minutes; password reset 10 per network per
  hour; access requests limited per network.
- **Retries:** the browser retries GETs only, on 503 or 429, twice (0.4 s,
  1.2 s). It keeps at most 2 calls in flight per tab and spreads push-triggered
  re-reads over up to 4 s. Writes are never retried automatically.
- **Errors:** JSON `{error}` messages; a 500 never includes internals. Logs
  carry ids and counts, not emails or PINs; the API access log has no IPs.
- **Live mode stays live:** a signed-in production build never shows sample
  data; on API errors it shows the error, not a fallback.
- **Failure recovery:** a failed invitation rolls back the Cognito user; failed
  scheduled runs retry and are recorded per hour (`RUN#cold-wave`); parallel
  shelter writes that collide on the job's lock item are retried with jitter
  (the lease is re-checked each time); the hold
  sweeper is idempotent; live-update batches that fail go to a dead-letter
  queue (screens still refresh by polling).

## 8. Monitoring and alerts

Every alarm sends to `blanketrun-ops-alerts`
(find its ARN with `aws sns list-topics --profile BlanketRun --region ap-south-1`).

| Alarm | Means | First step |
|---|---|---|
| `blanketrun-http-api-errors` / `blanketrun-auth-api-errors` | An API function crashed | Its log group; users saw a 500 |
| `blanketrun-api-5xx` | More than 5 server errors in 5 minutes | API access log, then function logs. A 503 "throttled" means the concurrency limit (section 10) |
| `blanketrun-release-expired-holds-errors` | The hold sweeper failed | Its log group; expired holds wait for the next run |
| `blanketrun-release-expired-holds-not-running` | No sweeper run for 10 minutes | EventBridge Scheduler: is the schedule enabled? |
| `blanketrun-cold-wave-scheduled-errors` | The hourly demand run failed | Its log group; `RUN#cold-wave` records each hour's status |
| `blanketrun-cold-wave-scheduled-not-running` | No demand run for 2 hours | Scheduler, as above |
| `blanketrun-events-publisher-errors` / `-lagging` | Live updates failing or behind | Screens still poll every 5 minutes |
| `blanketrun-events-dlq-not-empty` | Live-update batches were given up on | Inspect the queue; no data is lost, only pushes |

Subscribers: 3, all confirmed. To add one: SNS console
(Mumbai) → topic → Create subscription → Email; the person confirms by email;
check with `aws sns list-subscriptions-by-topic --profile BlanketRun --region ap-south-1 --topic-arn "$ALERTS_TOPIC_ARN"`.
Test delivery with one `aws sns publish` to the topic (it emails every
subscriber); never use `set-alarm-state` on a production alarm.

**Incident response.** 1) Acknowledge in the team channel. 2) Check the alarm's
first step above. 3) If users are affected, suspend the faulty action rather
than writing to DynamoDB by hand. 4) Fix by pull request; CI deploys.
5) Record what happened and the fix.

## 9. Browser acceptance test (2026-12-20, production)

Run on `https://blanket-run.antiroot.tech` with run `ae39ad15`'s six accounts
(credentials kept in the run's state file, never pasted anywhere). Only E2E
records were changed, and all of them were deleted afterwards (below).

| # | Check | Result |
|---|---|---|
| 1–2 | Every role signs in; menus match the role; wrong TOTP refused; sign-out | Pass |
| 3–4 | Admin lists load in pages; invite a `+e2e-ae39ad15-browser` volunteer | Pass |
| 5 | Change the e2e shelter manager's places (add Shelter Two, then back); none-selected refused; manager's session scope follows | Pass |
| 6 | Suspend the viewer with its browser open; reactivate | Pass |
| 7 | e2e Van out of service (confirmation), not offered to volunteers, back in service | Pass |
| 8 | Audit log: entries for the above by name, kind filter, Load more, earlier day; no emails or tokens; non-admins get no panel and send no audit request | Pass |
| 9 | Donation + intake check: stock 15 → 18; other centre not offered | Pass |
| 10 | Shelter counts saved; stale save refused (409); PIN set; demand "Awaiting review" | Pass |
| 11 | Claim, hold timer, cancel: stock 18 → 16 → 18 | Pass |
| 12 | Collect, wrong PIN refused, deliver: shelter blankets 8 → 10 | Pass |
| 13 | A volunteer can't see another's runs | Pass |
| 14 | Viewer: every action refused | Pass |
| 15 | Admin's screen updates within 4–9 s of a volunteer's claim | Pass |
| 16 | Network off, act, reconnect: clear error, recovery, no sample data | Pass |
| Auth | Volunteer sign-up request; password-reset request and wrong code; 17-minute session; sign-out | Pass (see section 4 for what needs an inbox) |

Across all runs: no console errors apart from the expected signed-out
`/auth/refresh` 401, no unexpected 4xx/5xx, requests only to the site, the API,
AppSync and map tiles, and no sample names.

**Cleaning up a test run.** `apps/api/scripts/e2e-live.ts cleanup-plan` lists
exactly what would be deleted (the run's Cognito users, and records naming its
`e2e-` ids or users); audit entries, job history, locks and forecasts are never
in it. Review it, then run `cleanup` with the same state file within 15
minutes; it re-checks each record before deleting and reads everything back.

Run `ae39ad15` was cleaned up on 2026-12-20 with approval: 7 Cognito users
(six role accounts and one browser-test invitation) and 143 records (32
centre, 5 shelter, 1 van, 9 user, 4 access request, 9 reservation, 9
volunteer-run, 1 van-run, 2 PIN-guard and 71 session records). A read-only scan
afterwards found no E2E records or users left except the **189 audit entries,
kept on purpose**: the audit log is append-only and the cleanup never edits it.
Those entries still name `e2e-` places by id on the days of the run.

## 10. AWS quota status

| Quota | Value | Status |
|---|---|---|
| Lambda concurrent executions (`L-B99A9384`, ap-south-1) | **10** (current limit) | Increase to 1,000 requested for longer-term scaling (request `e3399a4de67f4854a129fd7f02d55cbeqqBRaSVc`), status `CASE_OPENED`, support case **179776781700100**. **Pending AWS approval; not granted** |

10 is acceptable for the hackathon and small teams. It is shared by all five
functions. Safeguards in the browser: at most 2 API calls in flight per tab,
push-triggered re-reads spread over up to 4 seconds with a 15-second floor per
tab, and automatic retries (twice, 0.4 s then 1.2 s) for reads that come back
throttled (503) or rate-limited (429). Writes are never retried automatically.
On 2026-12-20, before the per-tab limit dropped from 4 to 2, a few open
dashboards reached 10 several times and one read was throttled and retried.

Following up: the account has no paid Support plan, so the Support API isn't
available; reply on case 179776781700100 in the **AWS Support Center console**
(account owner), asking for at least **100** if 1,000 isn't possible. Service
Quotas allows only one open request per quota, so don't file a duplicate.
Check the result with
`aws service-quotas get-service-quota --profile BlanketRun --region ap-south-1 --service-code lambda --quota-code L-B99A9384 --query Quota.Value`.
Don't set reserved concurrency to work around it: AWS keeps 10 unreserved, so
none is possible today, and it would starve the other functions.

## 11. Backup and recovery

Point-in-time recovery is on with 35 days of history, and the table has
deletion protection. A restore creates a **new** table and never touches
the live one. Cognito users aren't in the table: the user pool has its own
deletion protection, and the profiles the app relies on are in the table.

Drill plan (needs approval: it creates and then deletes one table; the
`BlanketRun` identity is allowed every step, checked by IAM simulation):

1. Record the live table's item count:
   `aws dynamodb scan --profile BlanketRun --region ap-south-1 --table-name blanketrun --select COUNT --consistent-read`
2. Restore (a few minutes at this size):
   `aws dynamodb restore-table-to-point-in-time --profile BlanketRun --region ap-south-1 --source-table-name blanketrun --target-table-name blanketrun-restore-drill-YYYYMMDD --use-latest-restorable-time`
   then wait: `aws dynamodb wait table-exists --profile BlanketRun --region ap-south-1 --table-name blanketrun-restore-drill-YYYYMMDD`.
3. Compare: the scan count, `gsi1` present, and three items read from both
   tables: a centre `PROFILE`, a shelter `PROFILE` and the `RUN#cold-wave`
   record. The restored table has no stream, TTL, PITR or deletion
   protection (restores don't copy them); that's expected for a drill.
4. Delete only the drill table:
   `aws dynamodb delete-table --profile BlanketRun --region ap-south-1 --table-name blanketrun-restore-drill-YYYYMMDD`.
   The live table can't be deleted by mistake: deletion protection is on.
5. Record here: date, restore duration, counts, result.

Cost: about $0.15 per GB restored; the table is under 1 MB, so under a cent.
A real recovery restores the same way, then points the app at the restored
table (`TABLE_NAME` in infra) through a reviewed PR, and re-enables the
stream, TTL, PITR and deletion protection on it.


## 12. Cost

**Actual billing** (Cost Explorer, 2026-12-20): November $0.00; 1–20
December $0.006 of usage, fully covered by credits. Budget
`blanketrun-monthly` ($60/month, measured without credits) emails at 50%,
75% and 100% of actual spend and 100% of forecast. The remaining $40 of the
$100 hackathon credits is a buffer.

Everything below is an **estimate** from ap-south-1 list prices and stated
assumptions, not billing data. Check the AWS pricing calculator before
relying on it.

**How load is generated.** A signed-in tab re-reads all its data (about 10
API calls) when a push update arrives and on a timer. With PR #33 that's
every 5 minutes while push is connected, and at most once per 15 seconds
per tab for pushes. Every write is pushed to every open tab, so traffic
grows with *writes × open tabs*. Each API call costs about $2.50 per
million all-in: API Gateway $1.00, Lambda about $1.07 (arm64, 512 MB,
~130 ms), DynamoDB about $0.43 (about 3 read units).

Assumptions: 30% of active users keep a tab open 8 hours a day, and each
active user makes about 5 writes a day.

| | Demo (5 tabs, 4 h/day) | 100 users | 500 users | 1,000 users |
|---|---|---|---|---|
| Open tabs (peak) | 5 | 30 | 150 | 300 |
| API calls a month | ~0.2M | ~5M | ~90M | ~180M+ |
| Peak API rate | <1/s | ~6/s | **~105/s** | **~210/s** |
| API Gateway | $0 (free tier) | ~$5 | ~$90 | ~$180 |
| Lambda | $0 (free tier) | ~$5 | ~$95 | ~$190 |
| DynamoDB (on demand) | <$0.50 | ~$2 | ~$40 | ~$80 |
| AppSync Events (deliveries, connection-minutes) | $0 | ~$1.50 | ~$32 | ~$130 |
| CloudWatch (10 alarms free; logs over 5 GB) | $0 | ~$2 | ~$35 | ~$70 |
| Cognito Essentials (free to 10,000 MAU) | $0 | $0 | $0 | $0 |
| Amplify hosting | $0 | ~$1–2 | ~$5 | ~$10 |
| SNS, EventBridge Scheduler | $0 | $0 | $0 | $0 |
| **Estimated total** | **~$1** | **~$18** | **~$300** | **~$650** |

**The 500 and 1,000 columns can't run on today's design.** The API stage
allows 25 requests a second, and this account's Lambda concurrency limit is
**10** (new-account default, shared by all five functions), so requests
would be throttled long before those bills. Today's design comfortably
serves about 100 active users (30 open tabs).

**Three largest cost drivers, and their controls:**
1. **Push-triggered full re-reads (writes × open tabs).** Control: apply
   push payloads directly and re-read only the record that changed (the
   events already name it). That cuts a push from about 10 calls per tab to
   0–1, giving an estimated ~$25 at 500 users and ~$50 at 1,000. This is the
   next engineering step before scaling past about 100 users.
2. **Timer re-reads from idle dashboards.** Controlled by PR #33 (5 minutes
   while push works; paused when the tab is hidden).
3. **CloudWatch log ingestion** (every request writes access, REPORT and
   app lines). Control: keep 14-day retention, log ids and counts only (as
   now), and drop the per-request info lines in http-api if volume grows.

**Free tier versus credits.** At demo and 100-user scale, Lambda (1M
requests and 400,000 GB-s), CloudWatch (10 alarms, 5 GB of logs), Cognito
(10,000 MAU), EventBridge Scheduler (14M invocations) and SNS email absorb
most of it. API Gateway's 1M-request free tier applies only in the
account's first 12 months. Whatever remains is drawn from the $100 of
credits before any card charge.

**Lambda concurrency quota:** see section 10. A quota increase is free.

## 13. Performance notes

- Lambda: http-api averages 128 ms (cold starts up to 1.4 s) and peaks at
  239 MB of 512 MB; no throttles. Memory is about right.
- DynamoDB partitions: centre stock items are the hottest keys (every claim
  updates one), well within one partition's 1,000 writes per second.
- API throttling: 25 requests per second (burst 50) for the whole API, and
  only 10 concurrent Lambda executions in the account (see Cost). With
  PR #33 the request *rate* is fine for about 30 open dashboards, but the
  concurrency limit of 10 is reached by bursts from a few tabs (section 10).
- Web assets are content-hashed and served by Amplify's CDN.

## 14. Production checklist

- [ ] All PR checks completed and passed before merge; `main`'s `ci`, `infra`
      and `deploy-web` runs succeeded on the merged commit
- [ ] Amplify's latest job is `SUCCEED` for that commit; the site and
      `https://api.blanket-run.antiroot.tech/v1/config/realtime` (expect 401
      signed out) answer
- [ ] 10 alarms `OK`; DLQ empty; at least two confirmed alert subscribers
- [ ] Lambda concurrency increase approved before scaling past a few dozen
      simultaneous users (pending; 10 is fine for the demo)
- [ ] Two platform admins, each with their own TOTP
- [ ] Real centres, shelters (with positions), vans and managers loaded
      (section 5); handover PINs set and given out in person
- [x] E2E run `ae39ad15` cleaned up (2026-12-20)
- [ ] SES set up before inviting more than a few dozen people (section 16)

## 15. Demo walkthrough (about 10 minutes)

1. Open the site signed out: the 3D village and public pages.
2. Sign in as the admin (password + TOTP). Administration: People, Vans,
   Change places on a manager (review → confirm).
3. Sign in as a centre manager in a second browser: record a donation and its
   intake check; available stock rises.
4. As a volunteer: claim for a shelter (the hold timer starts), collect,
   deliver with the shelter's PIN. The admin's screen updates within seconds.
5. As the shelter manager: tonight's demand from the cold-wave run; accept it.
6. Back as admin: Activity → Audit log shows each step by name.
Use dedicated demo accounts and places only; never real people's data in a
demo. A walkthrough changes real records (stock, holds, audit entries), so
reset or remove its data afterwards the same careful way as a test run.

## 16. Known limitations (not done)

- **Lambda concurrency is 10** until AWS approves the increase to 1,000;
  heavier simultaneous use can see brief throttling (reads are retried).
- Invitation acceptance, a completed password reset and TOTP enrolment by a
  new admin were **not** browser-tested (they need a real inbox).
- Email goes through Cognito's built-in sender: about 50 a day, no delivery
  reports, from `no-reply@verificationemail.com`. SES is recommended.
- No vehicle tracking: vans have status and capacity only.
- A manager's open screen shows new place controls only after a reload or
  within 15 minutes (the API enforces changes at once).
- AppSync subscriptions of a suspended user stay open until the 15-minute
  token expires; the channel carries ids and counts only.
- `/auth` shares one rate limit across sources, so a flood slows sign-in for
  everyone (per-network limits soften it); no WAF.
- Cold-wave runs after midnight still target the night in progress; changing
  that waits for the product owner's decision.
- The restore drill (section 11) hasn't been run.

## 17. Demonstration accounts in production (`demo-seed`)

Separately from the browser demonstration, production holds a seeded
demonstration dataset, created on 2026-12-20 and marked `invitedBy:
"demo-seed"` on its first account. A read-only inventory on 2026-12-20:

| Kind | Count | Notes |
|---|---|---|
| Cognito users `demo-*` | 10 | All confirmed and enabled: 1 admin, 2 centre managers, 2 shelter managers, 4 volunteers, 1 operations viewer |
| User profiles | 10 | The admin is marked `demo-seed`; the other 9 were invited by that admin |
| Place assignments | 8 | Managers' centres and shelters |
| Centres | 3 | With 7 stock items, 7 donation batches and 22 movements |
| Shelters | 5 | With 5 need records |
| Vans | 3 | |
| Reservations | 5 | All delivered, with their volunteer and van records |
| PIN guards | 10 | Lockout counters from the seeded handovers |
| Audit entries | 29 | Kept: the audit log is append-only |

Every centre, shelter and van in production today belongs to this dataset,
so signed-in dashboards currently show it as live data. No real operational
records exist yet, apart from the real administrator's account.

**Open decision.** The demo admin account holds the full platform-admin
role (Cognito `admin` group, TOTP enrolled). Anyone with its credentials can
change any record and suspend other accounts, including the real admin.
Before real use, the owner should disable or downgrade it, and either
remove the seeded places or keep them clearly separate from real ones. Those
are data changes, so they need approval and haven't been made.
