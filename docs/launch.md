# Launch runbook

How Blanket Run goes from "deployed" to "in use", and how it is run after
that. Facts below were read from the live account (466578118722,
ap-south-1) on 2026-12-20; re-check anything marked as an estimate before
relying on it.

## 1. Where things stand

| Area | State |
|---|---|
| API (HTTP API `4tsj5umbj2`, 5 routes, JWT authorizer) | Deployed from main 4249f05; 0 Lambda errors or throttles in the last 24 h |
| Data (DynamoDB `blanketrun`) | On demand, deletion protection on, point-in-time recovery on (35 days), TTL on `ttl`, stream to the live-update publisher |
| Sign-in (Cognito `ap-south-1_tCO8qvMoV`) | 5 groups; TOTP optional in the pool, required by the app for admins; email from Cognito's built-in sender |
| Scheduled jobs | Hold sweeper every minute, cold-wave run hourly at :05 IST, both enabled and succeeding |
| Live updates (AppSync Events `blanketrun-events`) | Working; payloads carry ids and counts only |
| Alarms | 5 alarms, all OK, all pointing at `blanketrun-ops-alerts`, which has **no subscribers** |
| Web (Amplify `blanketrun-web`, `https://blanket-run.antiroot.tech`) | Deployed in preview mode (sign-in off, labelled sample data) |
| API custom domain `api.blanket-run.antiroot.tech` | Certificate requested, **pending DNS validation**; domain not created yet |
| Logs | 14-day retention on every function and the API access log |
| Budget alert | None set |

Live end-to-end tests (run `ae39ad15`, API only, against the deployed
stack) passed 156 of 156 checks: sign-in and TOTP, sessions, role and
resource isolation, idempotency, the reservation race, pickup and delivery
PINs and lockout, van status, scoped lists and pagination, hold expiry,
cold-wave demand and the manager's decision, live events and stock
reconciliation. **No browser has signed in against the deployed API yet**:
that needs the custom domain.

## 2. Go-live sequence

Each step names who does it. Nothing here needs a new AWS service.

1. **Cloudflare, team (DNS only, not proxied):** add the certificate
   validation record.

   | Type | Name (in the `antiroot.tech` zone) | Target | Proxy |
   |---|---|---|---|
   | CNAME | `_020ef0ca58aaaac65ca48eac3c7b5948.api.blanket-run` | `_02c214969e4158bf53be26712f7ff133.wzccmgtwzk.acm-validations.aws` | DNS only (grey cloud) |

   Cloudflare appends the zone, so the full name becomes
   `_020ef0ca58aaaac65ca48eac3c7b5948.api.blanket-run.antiroot.tech`. Don't
   type the zone name again, and don't include the trailing dot. Check it
   with `dig +short CNAME _020ef0ca58aaaac65ca48eac3c7b5948.api.blanket-run.antiroot.tech @1.1.1.1`:
   it must print the target. ACM usually issues within 30 minutes of that.
2. **Engineer:** confirm the certificate is `ISSUED`
   (`aws acm describe-certificate --profile BlanketRun --region ap-south-1 --certificate-arn arn:aws:acm:ap-south-1:466578118722:certificate/2cb6358d-3899-411e-8877-c46413eb32f7 --query Certificate.Status`),
   then open the PR that sets `api_domain_phase = "on"`. Its plan should
   only create the API Gateway domain name and its API mapping. Merge after
   review; CI applies it.
3. **Cloudflare, team:** add the API record from the apply output
   (`api_dns_records`, a `d-….execute-api.ap-south-1.amazonaws.com`
   target).

   | Type | Name | Target | Proxy |
   |---|---|---|---|
   | CNAME | `api.blanket-run` | the target in the `api_dns_records` output | DNS only (grey cloud) |

   Proxied (orange cloud) breaks it: the certificate is AWS's, not
   Cloudflare's.
4. **Engineer:** check `https://api.blanket-run.antiroot.tech/v1/config/realtime`
   answers 401 (the API is there and wants a sign-in), and that the
   certificate covers the name.
5. **Repository admin:** set the GitHub repository variables (Settings →
   Secrets and variables → Actions → Variables; public build settings, not
   secrets): `VITE_AUTH_MODE=cognito`,
   `VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech`. Re-run
   `deploy-web`. Its summary must say "Production build". Until both are
   set, `deploy-web` publishes nothing: sample-mode builds are never
   published.
6. **First admin:** section 3.
7. **Engineer and admin:** browser test every role (section 8) with the e2e
   identities, then clean the e2e data up (section 9).
8. **Admin:** load the real places and people (section 4).
9. **Ops lead:** subscribe to alerts (section 6) and set a budget alert.

## 3. The first administrator

The real admin account (`ranasushant807@gmail.com`) exists in Cognito and
has a `PLATFORM_ADMIN` profile. It has never signed in; Cognito holds it in
`FORCE_CHANGE_PASSWORD`.

1. Find Cognito's invitation email ("Your temporary password", from
   `no-reply@verificationemail.com`). If it has expired (7 days) or is lost,
   an engineer resends it:
   `aws cognito-idp admin-create-user --profile BlanketRun --region ap-south-1 --user-pool-id ap-south-1_tCO8qvMoV --username ranasushant807@gmail.com --message-action RESEND`.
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

## 4. Loading real data

Everything goes through the admin screens or the API, so every change is
audited. Don't write to DynamoDB by hand. Nothing below should be invented:
each value comes from the organisation running the operation.

| What | Who enters it | How | Notes |
|---|---|---|---|
| Collection centres | Admin | `POST /v1/centres` (admin screen) | Id, name, address, map position if known |
| Shelters | Admin | `POST /v1/shelters` | Id, name, district, capacity, position. Without a position the cold-wave run can't forecast for it |
| Vans | Admin | `POST /v1/vehicles` | Label, capacity slots, home centre. Vans have no GPS tracking |
| Centre managers | Admin | `POST /v1/users`, role `COLLECTION_CENTRE_MANAGER`, `centreIds` | Invitation email; they set a password at first sign-in |
| Shelter managers | Admin | `POST /v1/users`, role `SHELTER_MANAGER`, `shelterIds` | Then set the shelter's handover PIN (`PUT /v1/shelters/{id}/pin`) |
| Volunteers | Volunteer, then admin | Access request on the sign-in page, admin approves | One pending request per email; 5 requests per IP per hour |
| Operations viewers | Admin | `POST /v1/users`, role `OPERATIONS_VIEWER` | Read only |
| Opening stock | Centre manager | Donation, then intake check (`/donations`, `/intake/{id}/process`) | Only checked stock becomes available |
| Shelter occupancy and stock on hand | Shelter manager | `PUT /v1/shelters/{id}/counts` | Drives tomorrow's demand; update it daily |

Order: centres and shelters, then vans, then managers, then volunteers,
then stock and counts. The next hourly cold-wave run after a shelter has a
position and an occupancy produces its first demand suggestion.

## 5. Who does what

| Duty | Role | Backup |
|---|---|---|
| Approve volunteers | Platform admin | Second admin |
| Accept or change cold-wave demand | The shelter's manager, before the evening | Platform admin |
| Record donations and intake checks | Centre manager | Platform admin |
| Keep occupancy and stock on hand current | Shelter manager, daily | Platform admin |
| Pickup | Volunteer, at the centre, with the reservation | Centre manager confirms the handover |
| Delivery | Volunteer, with the shelter's PIN | Shelter manager gives the PIN in person, never in a group chat |
| Failed or abandoned delivery | Volunteer cancels; unclaimed holds release themselves after 15 minutes | Admin re-plans with a route change |
| Van out of service | Admin marks it, then reassigns | Centre manager reports it |
| AWS alarms | Ops lead (email subscriber to `blanketrun-ops-alerts`) | A second subscriber |
| Emergency changes (suspend a user, change scopes, change a plan) | Platform admin, audited | Second admin |
| Infrastructure changes | Engineers, by pull request only; CI applies | |

## 6. Alerts

Every alarm sends to `blanketrun-ops-alerts`
(`arn:aws:sns:ap-south-1:466578118722:blanketrun-ops-alerts`), on ALARM and,
for most, again on OK. CloudWatch's delivery to the topic is proven: the
alarm history shows "Successfully executed action" to it for three alarms
on 2026-12-19. One email subscriber is confirmed (2026-12-20); add a backup
person the same way.

1. AWS console → SNS (Asia Pacific (Mumbai)) → Topics →
   `blanketrun-ops-alerts` → Create subscription → Protocol: Email →
   the ops lead's address. Repeat for a backup person.
2. Each person clicks "Confirm subscription" in the email AWS sends.
3. An engineer checks: `aws sns list-subscriptions-by-topic --profile BlanketRun --region ap-south-1 --topic-arn arn:aws:sns:ap-south-1:466578118722:blanketrun-ops-alerts`
   lists them with real ARNs (not `PendingConfirmation`).
4. Test delivery without touching any alarm (approval needed: it sends one
   email to every subscriber, nothing else changes):
   `aws sns publish --profile BlanketRun --region ap-south-1 --topic-arn arn:aws:sns:ap-south-1:466578118722:blanketrun-ops-alerts --subject "Blanket Run alert test" --message "Test of the operations alert channel. No action needed."`
   Every subscriber should get it within a minute; check spam too. Don't use
   `set-alarm-state` on a production alarm to test: it can wake people for
   nothing and hides real state until the next evaluation.

What each alarm means:

| Alarm | Means | First step |
|---|---|---|
| `blanketrun-release-expired-holds-errors` | The hold sweeper failed; expired holds may not be released | Its log group; stock stays reserved until it runs again |
| `blanketrun-cold-wave-scheduled-errors` | The hourly demand run failed | Its log group; the last run's status is in `RUN#cold-wave` |
| `blanketrun-events-publisher-errors` / `-lagging` | Live updates are failing or behind | Screens still refresh every minute by polling |
| `blanketrun-events-dlq-not-empty` | Some live-update batches were given up on | Inspect the queue; no data is lost, only pushes |
| `blanketrun-http-api-errors` / `blanketrun-auth-api-errors` (PR #30) | An API function crashed | Its log group; users saw a 500 |
| `blanketrun-api-5xx` (PR #30) | More than 5 server errors in 5 minutes | The API access log, then the function logs |
| `blanketrun-release-expired-holds-not-running` / `blanketrun-cold-wave-scheduled-not-running` (PR #30) | A schedule stopped (10 minutes / 2 hours without a run) | EventBridge Scheduler: is the schedule enabled? |

| Alarm | Statistic, period | Fires when | Missing data | Notifies |
|---|---|---|---|---|
| `*-errors` (5 functions) | Sum, 5 min, 1 period | > 0 | not breaching | ALARM and OK |
| `events-dlq-not-empty` | Max, 5 min, 1 period | > 0 messages | not breaching | ALARM |
| `events-publisher-lagging` | Max iterator age, 5 min, 2 periods | > 5 min behind | not breaching | ALARM |
| `api-5xx` | Sum, 5 min, 1 period | > 5 | not breaching | ALARM and OK |
| `*-not-running` (2 jobs) | Sum of invocations; 5 min × 2 or 1 h × 2 | < 1 | **breaching** | ALARM and OK |

## 7. Backup and recovery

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

## 8. Browser acceptance test

Run after section 2, step 5, on `https://blanket-run.antiroot.tech`, using the
e2e run's six accounts (run `ae39ad15`). Their passwords and the admin's TOTP
secret are in the run's state file, readable only by its owner; never paste
them into a ticket or chat. Use a separate browser profile per role, and
keep DevTools open (Console and Network).

Anything created during the test must stay findable by cleanup: invite only
`+e2e-ae39ad15-…` addresses, register places as `e2e-…-ae39ad15`, and work
only with the e2e centre, shelter and van. Re-run `cleanup-plan` afterwards
and check every new record appears in it before approving cleanup.

| # | Role (account) | Steps | Pass when |
|---|---|---|---|
| 1 | Every role | Sign in; reload; open each page in the menu; sign out; reload | Signed in after reload; only that role's data; after sign-out the village is empty with "Signed out", no sample names |
| 2 | Admin (`admin`) | Sign in with password and TOTP | TOTP asked every time; wrong code refused |
| 3 | Admin | Admin page: users and access requests lists | Lists load in pages; no errors |
| 4 | Admin | Invite `ranasushant807+e2e-ae39ad15-browser@gmail.com` as a volunteer | Created as INVITED; Cognito sends the email |
| 5 | Admin | Change the e2e shelter manager's shelters to add `e2e-shelter2-ae39ad15`, then back | Saved; the manager sees the change after a refresh |
| 6 | Admin, viewer | Suspend `viewer` while its browser is open; then reactivate | The viewer's next action signs it out with a clear message; after reactivation it can sign in |
| 7 | Admin | Mark `e2e-van-ae39ad15` out of service and back | Version conflict shown if another tab changed it first |
| 8 | Admin | Audit page for today | Entries for the actions above, newest first, no emails shown |
| 9 | Centre manager (`centre`) | Open inventory; record a donation of 4 blankets with an intake check (3 accepted, 1 rejected, size M) | Available stock rises by 3; can't select `e2e-centre2-ae39ad15` |
| 10 | Shelter manager (`shelter`) | Update occupancy and stock on hand; open tonight's demand | Saved; tonight's decision shows (accepted earlier); a stale save in a second tab is refused, not overwritten |
| 11 | Volunteer (`vol1`) | Claim 2 blankets for the e2e shelter; watch the hold timer; cancel | Held then released; stock back |
| 12 | Volunteer (`vol1`) | Claim again, collect, deliver with a wrong PIN, then the right one | Wrong PIN refused; delivery recorded; shelter stock rises |
| 13 | Volunteer (`vol2`) | Look for `vol1`'s reservations | Not visible |
| 14 | Viewer (`viewer`) | Try every action button | Each is refused with a message; nothing changes |
| 15 | Two browsers | Admin and `vol1` side by side; `vol1` claims | The admin's screen updates within seconds without reload |
| 16 | Any, with the network off | Disconnect, act, reconnect | A clear error, then recovery; no sample data appears |

Overall pass: every row passes, the Console shows no errors (the first
signed-out `/auth/refresh` 401 is expected), and the Network panel shows
calls only to the site, `api.blanket-run.antiroot.tech`, the AppSync
realtime host and map tiles.

## 9. Cleaning up a test run

`apps/api/scripts/e2e-live.ts cleanup-plan` lists exactly what a run's
cleanup would delete (its Cognito users, and records whose keys name its
`e2e-` ids or its users). It keeps audit entries, job history, forecasts
and locks. Review the list, then run `cleanup` with the same state file.

## 10. Decisions still open

**Suspended users and live updates.** The API refuses a suspended user at
once. AppSync Events authorises subscriptions with the Cognito access
token, which stays valid for up to 60 minutes, and a socket that is already
open isn't closed when the user is suspended. What leaks is ids and counts
(no names, emails or positions). Options:

| Option | Effect | Cost |
|---|---|---|
| Accept, shorten token lifetime to 15 min | Exposure drops from 60 to 15 minutes; one more refresh per user per 15 minutes | $0 |
| Lambda authorizer on the channel namespace that checks the user's status | New subscriptions refused at once; open sockets stay until they reconnect | About $0.20 per million subscribe checks |
| Above, plus per-user channels | Open sockets also stop, because the old channel goes quiet | Redesign of the publisher; days of work |

Recommendation: the 15-minute token now, the authorizer later if the data
on the channel ever becomes sensitive.

**Sign-in flood.** The `/auth` routes share one limit (5 per second, burst
10), so a flood from one source slows sign-in for everyone. Access requests
already have a per-IP limit. WAF can't attach to an HTTP API directly; it
needs CloudFront in front of the API.

| Option | Effect | Cost |
|---|---|---|
| Accept | A flood delays sign-ins until it stops; no data at risk | $0 |
| Per-IP counter on `/auth/login` in DynamoDB (as for access requests) | A single source is cut off after N tries; a spread-out flood still hits the shared limit | A few cents a month |
| CloudFront + WAF rate-based rule | Floods are dropped at the edge | About $5 per month for the web ACL, $1 per rule, $0.60 per million requests, plus CloudFront |

Recommendation: the per-IP counter now (it's the pattern already in the
code), WAF only if a flood actually happens.

**Email.** Cognito's built-in sender allows about 50 emails a day, sends
from `no-reply@verificationemail.com`, and reports nothing about delivery.
Amazon SES with a verified `antiroot.tech` sender (SPF, DKIM, DMARC records
in Cloudflare) fixes all three. Cost: $0.10 per 1,000 emails; a new SES
account starts in the sandbox and needs a production-access request (about
a day). Recommendation: do it before inviting more than a few dozen people.

**Cold-wave runs after midnight.** Between 00:00 and 08:00 the hourly run
targets the night still in progress (its remaining hours), so a manager can
get a new pending suggestion at 3 a.m. for a night that's already being
served. The coming night only gets its suggestion from the 08:05 run.

| Option | Effect |
|---|---|
| Keep | Overnight temperature drops still raise tonight's suggestion; possible 3 a.m. review prompts |
| Target the next night from midnight | Planning happens in the day; the in-progress night is shown but not revised |
| Target the next night from a set hour (for example 04:00) | A compromise; one more setting to explain |

Recommendation: target the next night from midnight, if (as assumed)
deliveries don't happen overnight. This changes demand behaviour, so it needs a
product owner's yes before anyone codes it.

## 11. Cost

Prices are AWS list prices for ap-south-1 as best known on 2026-12-20, and
are estimates; check the AWS pricing calculator before budgeting. Usage
assumptions are stated, because the biggest driver is how long people keep
the dashboard open: each open tab re-reads its data once a minute (about
10 requests) besides receiving pushes.

| | Idle (no users) | 100 users | 1,000 users |
|---|---|---|---|
| Assumption | Scheduled jobs only | 30 tabs open 8 h a day, about 4.5M API requests a month | 300 tabs open 8 h a day, about 45M requests a month |
| API Gateway (HTTP, $1.00/M) | $0 | ~$4.50 | ~$45 |
| Lambda (arm64, 512 MB, ~130 ms average) | $0 (free tier) | ~$5 | ~$50 |
| DynamoDB on demand | <$0.50 | ~$2 | ~$20 |
| AppSync Events (connection-minutes and messages) | $0 | ~$1 | ~$8 |
| Cognito (Essentials, free to 10,000 MAU) | $0 | $0 | $0 |
| CloudWatch (5 alarms, logs at 14 days) | ~$1 | ~$2 | ~$8 |
| Amplify hosting (served from CDN) | <$1 | ~$1 | ~$5 |
| **Total, estimated** | **~$2 a month** | **~$15 a month** | **~$135 a month** |
| Optional: SES | | ~$0.10 | ~$1 |
| Optional: CloudFront + WAF | | ~$7 | ~$35 |

Free tiers (Lambda's 1M requests and 400,000 GB-s, CloudWatch's 10 alarms
and 5 GB of logs, and API Gateway's first-year 1M requests where it
applies) make the 100-user column lower in practice. The cheapest saving if
it grows: poll every 5 minutes instead of every minute while live updates
are connected, which cuts API, Lambda and DynamoDB costs by roughly 80%.

Actual spend so far (Cost Explorer): November $0.00; 1–20 December
$0.0058 of usage, fully covered by credits. The account is effectively
free today, so a budget is an early warning, not a cap.

Recommended budget (needs approval to create; the `BlanketRun` identity is
allowed to): monthly cost budget `blanketrun-monthly` of **$10**, measured
**without credits** (so it reflects real usage before any credits end),
email to the ops lead at 50% and 100% of actual spend and 100% of forecast.
$10 is about five times today's idle estimate and below the 100-user
estimate, so it fires on any unexpected growth or a runaway loop. The first
two budgets are free. AWS Budgets doesn't stop spending; it only alerts.

## 12. Performance notes

- Lambda: http-api averages 128 ms (cold starts up to 1.4 s) and peaks at
  239 MB of 512 MB; no throttles. Memory is about right.
- DynamoDB partitions: centre stock items are the hottest keys (every claim
  updates one), well within one partition's 1,000 writes per second.
- API throttling: 25 requests per second (burst 50) for the whole API.
  About 150 open dashboards polling once a minute use about 25 requests per
  second, so beyond that the poll interval (above) or the limit must change.
- Web assets are content-hashed and served by Amplify's CDN.
