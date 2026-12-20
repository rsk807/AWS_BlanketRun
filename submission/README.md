<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../apps/web/public/branding/blanket-run-primary.webp">
    <img src="../apps/web/public/icon.png" alt="BlanketRun logo" width="180">
  </picture>
</p>

<h1 align="center">BlanketRun</h1>

<p align="center"><strong>Warmth where it's needed, before nightfall.</strong><br>
Weather-aware winter-relief coordination: donated blankets and jackets reach night shelters before the cold does.</p>

<p align="center">
  <strong>Team Beyond Bytes</strong><br>
  Sushant Kumar · Yashraj Narke · Ashish Sharma · Vanshika Kaushal
</p>

<p align="center">
  <a href="https://blanket-run.antiroot.tech">Live application</a> ·
  <a href="https://github.com/rsk807/AWS_BlanketRun">GitHub repository</a> ·
  <a href="https://www.youtube.com/watch?v=Cs3y2GBKit0">Demo video</a>
</p>

<p align="center"><sub>Submission to <strong>WeMakeDevs × AWS Winter Hacks</strong> · December 2026 · Serverless on AWS, ap-south-1 (Mumbai)</sub></p>

---

## Contents

| | Section | | Section |
|---|---|---|---|
| A | [Project identity](#a-project-identity) | K | [AWS services, one by one](#k-aws-services-one-by-one) |
| B | [Executive summary](#b-executive-summary) | L | [Security and reliability engineering](#l-security-and-reliability-engineering) |
| C | [Vision and humanitarian motivation](#c-vision-and-humanitarian-motivation) | M | [Testing and validation](#m-testing-and-validation) |
| D | [Problem statement and proposed solution](#d-problem-statement-and-proposed-solution) | N | [Impact and measurable outcomes](#n-impact-and-measurable-outcomes) |
| E | [Scope of work](#e-scope-of-work) | O | [Cost-conscious design and scalability](#o-cost-conscious-design-and-scalability) |
| F | [End-to-end operational workflow](#f-end-to-end-operational-workflow) | P | [Deployment and project links](#p-deployment-and-project-links) |
| G | [Features and why they matter](#g-features-and-why-they-matter) | Q | [Team and individual contributions](#q-team-and-individual-contributions) |
| H | [System architecture](#h-system-architecture) | R | [Limitations and future scope](#r-limitations-and-future-scope) |
| I | [Maps, geography and the 3D village](#i-maps-geography-and-the-3d-village) | S | [Conclusion](#s-conclusion) |
| J | [Technology stack](#j-technology-stack) | | |

---

## A. Project identity

| | |
|---|---|
| **Project** | BlanketRun |
| **Hackathon** | WeMakeDevs × AWS Winter Hacks |
| **Team** | Beyond Bytes (4 members, see [section Q](#q-team-and-individual-contributions)) |
| **Domain** | Humanitarian logistics and winter relief |
| **What it is** | A web platform that coordinates donated blankets and jackets from collection centres to night shelters, driven by the overnight forecast |
| **Status** | Deployed to production on AWS. Every workflow runs end to end. Not yet used in a real relief operation |
| **Live application** | https://blanket-run.antiroot.tech (signed out, it opens a labelled interactive demonstration) |
| **Source code** | https://github.com/rsk807/AWS_BlanketRun |
| **Demo video** | [https://www.youtube.com/watch?v=Cs3y2GBKit0](https://www.youtube.com/watch?v=Cs3y2GBKit0) |

---

## B. Executive summary

**BlanketRun** helps winter-relief teams get the right warm clothing to the
right night shelter before the coldest hours. It serves five groups: the
collection centres that receive donations, the shelters that house people
overnight, the volunteers who carry stock between them, the administrators
who run the operation, and observers who need a read-only picture.

**The problem.** In a cold wave, relief often reacts after the temperature
drops. Stock sits in one centre while another shelter runs out. Need is
estimated by hand. Two volunteers can set out for the same last box, and
nobody can confirm a delivery really arrived.

**The approach.** BlanketRun puts the whole operation into one shared,
correct picture:

- An **hourly forecast job** turns each shelter's occupancy and the overnight
  low into a suggested need for tonight. The shelter manager approves it.
- **Concurrency-safe reservations** let a volunteer hold stock for 15 minutes
  in a single database transaction, so stock can never be promised twice.
  Unclaimed holds return automatically.
- **PIN-confirmed handover**: a delivery counts only when the shelter confirms
  it with its handover PIN.
- **Live dashboards**, a geographic map and a 3D winter village show every
  change within seconds.

**What makes it different.** The engineering puts correctness first: every
stock movement is a conditional DynamoDB transaction, and every
administrative change is audited. The data is honest: live data is never
mixed with illustrative data, and vans without GPS are never drawn as if
tracked. The serverless design means nothing runs, and almost nothing is
billed, while nobody is using it.

---

## C. Vision and humanitarian motivation

Cold waves are forecast days in advance, yet the people most exposed to them
(those sleeping in night shelters or without shelter at all) depend on relief
that is often organised at the last minute. A blanket that arrives the
morning after the coldest night arrives too late.

The difficulties are rarely a lack of goodwill. They are coordination gaps:

| Gap | What happens on the ground |
|---|---|
| **Fragmented donation collection** | Donations arrive at several centres, recorded on paper or in separate spreadsheets |
| **No inventory visibility** | Nobody knows, in one place, how much usable stock exists and where |
| **Volunteer and transport coordination** | Volunteers and vans are assigned by phone, so effort is duplicated and runs collide |
| **Uncertain shelter demand** | Occupancy changes nightly, and the night's temperature decides how much each person needs |
| **Last-mile accountability** | A delivery is reported, not confirmed. Stock can be "in transit" indefinitely |

**Our vision** is one coordinated operational system connecting donors,
collection centres, volunteers and shelters:

- Every unit of stock is counted once, held by at most one person, and either
  delivered or returned.
- Need is known before nightfall, from the forecast, not after the cold
  arrives.
- Each person sees the work that is theirs, and the most urgent run is
  obvious.
- Every delivery is confirmed by the shelter that received it.

---

## D. Problem statement and proposed solution

**Problem statement.** Winter-relief operations lack a shared, trustworthy
view of stock, need and movement. As a result, warm clothing is unevenly
distributed during the nights it matters most, and nobody can show where
donations went.

**Proposed solution.** A role-based web platform, backed by a serverless AWS
backend, that records donations, keeps stock exactly consistent, forecasts
tonight's need, coordinates volunteer runs, and confirms each delivery.

### Problem-to-solution mapping

| Operational problem | BlanketRun's answer | Where it lives |
|---|---|---|
| Donations recorded inconsistently | Donation intake per centre, with a quality check before stock counts | `apps/api/src/inventory/intake.ts` |
| No single view of stock | Per-centre stock split into available, held, collected and delivered | DynamoDB `CENTRE#…/ITEM#…` records |
| Need guessed by hand | Hourly forecast for every shelter, turned into a suggested need | `packages/domain`, `cold-wave-scheduled` |
| Same stock promised twice | Conditional transaction per claim, with a 15-minute hold | `apps/api/src/reservations` |
| Abandoned claims lock stock | Every-minute sweeper returns expired holds exactly once | `release-expired-holds` |
| Deliveries not verifiable | Shelter handover PIN (hashed, with lockout) completes the delivery | `apps/api/src/security/pin.ts` |
| Nobody sees changes in time | Push events to every open dashboard within seconds | DynamoDB Stream → AppSync Events |
| No accountability for admin actions | 400-day audit log of every administrative change | `AUDIT#day` records |

### Stakeholders and responsibilities

| Stakeholder | Responsibility in BlanketRun |
|---|---|
| Donor | Hands over blankets and jackets at a collection centre (recorded by the centre; donors don't need an account) |
| Collection centre manager | Records donations, runs the intake quality check, manages the centre's vans |
| Shelter manager | Records occupancy and stock, reviews tonight's suggested need, sets the handover PIN |
| Volunteer | Claims stock for a shelter, collects it, delivers it with the shelter's PIN |
| Platform admin | Invites people, approves access requests, assigns places, manages vans, reads the audit log |
| Operations viewer | Follows the operation read-only |

### Expected improvements

- Shelters learn their need **before** the cold night instead of after it.
- Stock is **never double-allocated**, and abandoned claims free themselves.
- Every delivery has a **confirmed** handover and a record.
- Coordinators spend less time on calls, because everyone sees the same live picture.

---

## E. Scope of work

### E.1 Project objectives

1. Give relief teams one consistent view of donated stock, shelter need and deliveries.
2. Estimate each shelter's need for tonight from the forecast, automatically.
3. Guarantee that stock is never promised twice under concurrent use.
4. Confirm every delivery at the receiving shelter.
5. Enforce role-based access on the server, with an audit trail.
6. Run on a low-cost, serverless AWS architecture, defined as code.
7. Let anyone understand the product without an account, through a clearly labelled demonstration.

### E.2 Scope and boundaries

**In scope:** the operational chain from donation intake to confirmed
delivery at a shelter, plus forecast-driven demand, access control, live
updates, monitoring and the public demonstration.

**Boundaries:** distribution to individuals inside a shelter, donor-facing
fundraising, and vehicle telematics are outside the system.

### E.3 Functional requirements

| ID | Requirement | Status |
|---|---|---|
| FR-1 | Record a donation (item, quantity, donor reference) at a centre | Implemented |
| FR-2 | Accept or reject a donation batch in an intake check; only accepted units become available | Implemented |
| FR-3 | Show per-centre stock: available, held, collected, delivered | Implemented |
| FR-4 | Record shelter occupancy and on-hand stock, with stale-edit protection | Implemented |
| FR-5 | Suggest tonight's blankets and jackets per shelter from forecast and occupancy | Implemented |
| FR-6 | Let the shelter manager accept, edit or reject each suggestion, with revision history | Implemented |
| FR-7 | Let a volunteer claim stock for a shelter as a 15-minute hold | Implemented |
| FR-8 | Release expired holds automatically, exactly once | Implemented |
| FR-9 | Record collection, and complete delivery only with the shelter's PIN | Implemented |
| FR-10 | Manage vans: cargo slots, out of service, back in service | Implemented |
| FR-11 | Invite users, approve access requests, assign roles and places, suspend and reactivate | Implemented |
| FR-12 | Keep a 400-day audit log of administrative changes, filterable by day and kind | Implemented |
| FR-13 | Push changes to open dashboards within seconds | Implemented |
| FR-14 | Email the operations team about cold-wave forecasts and system alarms | Implemented |
| FR-15 | Offer a labelled, browser-only demonstration to signed-out visitors | Implemented |

### E.4 Non-functional requirements

| Area | Requirement | How it is met |
|---|---|---|
| Consistency | No overselling; exactly-once release | Conditional transactions, idempotency keys, versioned writes |
| Security | Server-enforced roles; no tokens in browser storage | JWT authorizer, per-request role and place checks, server-side sessions |
| Privacy | No personal data in logs or push events | Allowlisted payloads; ids and counts only in logs; no IP addresses |
| Availability | Recoverable data, visible failures | PITR (35 days), deletion protection, 10 alarms, dead-letter queue |
| Performance | Live changes visible within seconds | DynamoDB Stream → AppSync Events; measured 4–9 s end to end in the acceptance run |
| Cost | Pay only for use | Lambda, DynamoDB on demand, no servers or NAT gateways |
| Accessibility | Usable without the 3D scene or a mouse | Text alternative for the village, keyboard-operable panels, announced status changes |
| Operability | Infrastructure reproducible and reviewed | OpenTofu, applied by CI from `main` after pull-request review |

### E.5 User roles and responsibilities

| Role | Can do | Cannot do |
|---|---|---|
| Platform admin | Everything: accounts, places, vans, demand policy, audit log | Suspend their own account |
| Collection centre manager | Donations, intake checks and vans at **their** centres | Other centres, accounts, audit log |
| Shelter manager | Occupancy, stock, PIN and tonight's need at **their** shelters | Other shelters, accounts, audit log |
| Volunteer | Claim, collect, deliver and cancel **their own** runs | Others' runs, any management action |
| Operations viewer | Read dashboards | Any change |
| Signed-out visitor | Explore the demonstration | Any live data or API route |

### E.6 Functional modules and scope matrix

| Module | Description | Implementation status | Expected outcome |
|---|---|---|---|
| Donation intake | Record donations and run the quality check | **Implemented (live)** | Only checked stock becomes available |
| Centre inventory | Per-centre stock and movement history | **Implemented (live)** | One trusted stock figure per centre |
| Reservations | 15-minute holds in one conditional transaction | **Implemented (live)** | No stock promised twice |
| Hold cleanup | Every-minute release of expired holds | **Implemented (live)** | Abandoned claims free stock automatically |
| Volunteer runs | Claim, collect, PIN-confirmed delivery | **Implemented (live)** | Accountable last mile |
| Vehicles | Cargo slots, in and out of service | **Implemented (live)** | Claims never exceed van capacity |
| Shelter demand | Occupancy, stock and tonight's need, with decisions | **Implemented (live)** | Need known before nightfall |
| Cold-wave forecasting | Hourly Open-Meteo forecast, alerts by email | **Implemented (live)** | Earlier preparation for cold nights |
| Administration | Invitations, approvals, places, suspension | **Implemented (live)** | Controlled, least-privilege access |
| Audit | 400-day log with filters | **Implemented (live)** | Transparent administrative history |
| Live updates | Push events to dashboards | **Implemented (live)** | Shared, current picture |
| Map | Centres, shelters, planned routes, urgency | **Implemented** (planned routes only, no tracking) | Spatial context for decisions |
| 3D village | Interactive winter village of centres, shelters and vans | **Implemented** (illustrative movement in the demonstration) | Intuitive overview for non-specialists |
| Public demonstration | Illustrative dataset and simulation in the browser | **Implemented (simulated, labelled)** | Anyone can evaluate the product safely |
| Vehicle GPS tracking | Live van positions | **Future scope** | n/a today |
| SMS / push to volunteers | Urgent-run notifications | **Future scope** | n/a today |

### E.7 Technology and integration scope

- **Frontend:** React web app, prerendered and hosted on AWS Amplify.
- **Backend:** API Gateway HTTP API with five Lambda functions, DynamoDB single-table design.
- **Identity:** Amazon Cognito user pool behind the app's own sign-in service.
- **Integrations:** Open-Meteo forecast API (server-side). OpenStreetMap tiles
  and the public OSRM routing demo (browser-side, map only).
- **Infrastructure:** OpenTofu, applied by GitHub Actions through OIDC.

### E.8 Security and reliability requirements

Server-side authorization on every write. Sessions held on the server, with
the access token in memory only. CSRF and origin checks on sign-in routes.
Per-network rate limits. PIN hashing with lockout. No personal data in logs
or events. Point-in-time recovery. Alarms on every function and schedule.
Details in [section L](#l-security-and-reliability-engineering).

### E.9 Deliverables

| Deliverable | Location |
|---|---|
| Production web application | https://blanket-run.antiroot.tech |
| Web app source | [`apps/web`](../apps/web) |
| API and scheduled jobs | [`apps/api`](../apps/api) |
| Shared domain rules | [`packages/domain`](../packages/domain) |
| Infrastructure as code | [`infra`](../infra) |
| CI/CD workflows | [`.github/workflows`](../.github/workflows) |
| Automated test suites | `apps/api/test`, `apps/web/src/**/*.test.ts`, `packages/domain/src/*.test.ts` |
| Architecture diagram | [`submission/assets/architecture/architecture.svg`](assets/architecture/architecture.svg) |
| Operations runbook | [`docs/launch.md`](../docs/launch.md) |
| This submission dossier | `submission/README.md` |

### E.10 Testing and acceptance criteria

| Criterion | Acceptance test |
|---|---|
| No overselling | 20 concurrent volunteers race for 10 blankets in threes: exactly 3 claims succeed, and stock ends consistent |
| Exactly-once release | Cancel, expiry and a second sweeper racing return stock once |
| Idempotency | A retried claim or donation returns the original result; reusing its id for different content is refused |
| Stale edits refused | An edit based on an old version gets 409 and a "changed by someone else" message |
| Role boundaries | Each role is refused outside its places; the viewer is refused on every write |
| Delivery proof | A wrong PIN is refused; repeated wrong PINs lock out |
| Live updates | A volunteer's claim appears on an admin's screen within seconds |
| Demonstration isolation | Signed out, no API data call is made; a network error never shows demonstration data |

Results are in [section M](#m-testing-and-validation).

### E.11 Deployment scope

Single production environment in AWS ap-south-1, on two custom domains (the
site and the API). Infrastructure is applied by CI when a change merges to
`main`; the web app is built and deployed to Amplify by CI.

### E.12 Out of scope

- Live vehicle GPS tracking. Vans have no trackers, so the map shows planned routes only.
- SMS or push notifications for volunteers.
- Donor accounts, fundraising or receipts.
- Distribution to individuals inside a shelter.
- Native mobile apps (the web app works on phones).

### E.13 Assumptions and dependencies

- Shelters and centres have coordinates for forecasts and maps.
- Open-Meteo stays reachable. If it isn't, a stale forecast is labelled and the run is retried.
- Each delivery happens with someone at the shelter who knows the handover PIN.
- Email reaches the operations team (Cognito's default sender for account
  emails; SNS for alerts).
- The AWS account's Lambda concurrency limit (currently 10) bounds peak load.

### E.14 Future enhancements

Summarised in [section R](#r-limitations-and-future-scope): apply push events
directly, raise Lambda concurrency, move account email to Amazon SES,
volunteer notifications, pilot metrics and multi-city policies.

---

## F. End-to-end operational workflow

```mermaid
flowchart LR
  donor([Donor]) -->|hands over items| intake
  subgraph Centre["Collection centre"]
    intake[Donation recorded] --> check{Intake check}
    check -->|accepted| stock[(Available stock)]
    check -->|rejected| reject[Not counted]
  end
  subgraph Demand["Shelter demand"]
    meteo[Hourly forecast] --> need[Suggested need]
    occ[Occupancy and stock] --> need
    need --> approve[Manager approves]
  end
  stock --> claim
  approve --> claim
  subgraph Run["Volunteer run"]
    claim["Claim: 15-minute hold<br/>(one transaction)"] --> pickup[Collected at centre]
    pickup --> deliver["Delivered:<br/>shelter PIN confirms"]
    claim -.->|not collected in time| expire[Hold expires]
  end
  expire -.->|stock returned exactly once| stock
  deliver --> shelter([Shelter distributes to residents])
```

1. **Donation.** A donor hands blankets or jackets to a collection centre.
   The centre manager records the batch (item, quantity, donor reference).
2. **Intake check.** The batch is accepted or rejected. Only accepted units
   become available stock, and processing is conditional, so a double click
   can't count it twice.
3. **Demand.** Every hour, the forecast job reads the overnight low for each
   shelter and calculates tonight's need: 1 blanket per person above 15 °C,
   2 between 8 and 15 °C, and 2 blankets plus a jacket below 8 °C, minus what
   the shelter already holds. The shelter manager accepts, edits or rejects
   the suggestion.
4. **Reservation.** A volunteer claims stock from a centre for a shelter. One
   DynamoDB transaction checks available stock and the van's free slots, then
   writes the hold, the shelter's inbound counter, a movement and an audit
   record together. If any condition fails, nothing is written.
5. **Expiry.** A hold lasts 15 minutes. The sweeper runs every minute and
   returns expired holds with conditional writes, so the stock comes back
   exactly once, even if a cancellation races it.
6. **Pickup and delivery.** The volunteer marks the stock collected, then
   completes the delivery with the shelter's handover PIN. The PIN is checked
   against a salted scrypt hash, and repeated wrong PINs lock out.
7. **Distribution.** The shelter distributes to residents. This step happens
   outside the system; BlanketRun's record ends at the confirmed handover.

---

## G. Features and why they matter

| Feature | How it is implemented | Why it matters operationally |
|---|---|---|
| **Donation intake** | Donation batches per centre, held as *pending* until a conditional intake check | Stock figures only include items fit to hand out |
| **Collection-centre inventory** | `available / held / collected / delivered` per item, versioned, with a movement log | Everyone trusts one number, and every change is traceable |
| **Concurrency-safe reservations** | `TransactWriteItems` with conditions on stock, van slots and reservation id; idempotency keys | The last blanket goes to one volunteer, never two |
| **Reservation cleanup** | Every-minute sweeper with conditional releases and a lease lock | Abandoned claims don't strand stock on a cold night |
| **Volunteer workflow** | Claim → collect → deliver with PIN; cancel own runs | Clear, accountable steps from shelf to shelter |
| **Vehicle management** | Vans with cargo slots; out of service and back; claims check free slots | Runs never exceed what a van can carry |
| **Shelter capacity and demand** | Occupancy, stock and need decisions with revision history and stale-edit protection | The manager's judgement stays in control, with a record |
| **Weather-driven cold-wave estimation** | Hourly Open-Meteo forecast per location; cold-wave flag when a night within 72 h is at or below 8 °C; email alert | Preparation starts days ahead, not on the night |
| **Role-based dashboards** | Five roles; each sees its own work; the API enforces every permission | Less noise, and no accidental changes outside a role |
| **Live event updates** | DynamoDB Stream → events-publisher → AppSync Events → browsers | Coordinators act on what is true now |
| **Audit and activity records** | Append-only audit records (400 days); activity feed; admin audit view with filters | Transparency for organisers and partners |
| **Map and 3D village** | Leaflet map of centres, shelters and planned routes; React Three Fiber village | Spatial understanding at a glance, for specialists and newcomers |
| **Day/night presentation** | Village lighting follows the visitor's local clock; snowfall as atmosphere | A calm, readable scene that reflects night-time operations |
| **Public demonstration** | Illustrative dataset and simulation run in the browser after a confirmed sign-out; labelled on every page | Judges and partners can try everything safely, with no access to live data |

**Concurrency Lab.** A dedicated page steps through three claim scenarios
(two claims with enough stock, a race for the last blankets, and a retried
request). At each step it shows the transaction lifecycle and the invariants
being checked: stock never negative, and every held unit has a reservation.

---

## H. System architecture

<p align="center">
  <a href="assets/architecture/architecture.svg">
    <img src="assets/architecture/architecture.png" alt="BlanketRun AWS solution architecture: browser and Amplify hosting, Cognito, API Gateway with auth-api and http-api Lambda functions, DynamoDB with its stream, events-publisher Lambda to AppSync Events with an SQS dead-letter queue, EventBridge Scheduler invoking the cold-wave and hold-release functions, Open-Meteo, SNS email alerts, CloudWatch alarms, IAM, ACM and S3 state" width="100%">
  </a>
</p>

<p align="center"><sub>Built with the official AWS Architecture Icons. Select the image for the scalable SVG.
Source: <a href="assets/architecture/build.py"><code>assets/architecture/build.py</code></a>.</sub></p>

### Component responsibilities

| Layer | Component | Responsibility |
|---|---|---|
| 1 · Presentation | Browser web app | Role dashboards, map, 3D village; holds the access token in memory only |
| | AWS Amplify Hosting | Serves the prerendered app from its CDN on the custom domain |
| | Public demonstration | Illustrative data and simulation in the browser; never calls the API |
| 2 · Identity | Amazon Cognito | User directory: invite-only, five role groups, TOTP required for admins |
| 3 · API and application | Amazon API Gateway | `/auth` (CSRF and origin checks) and `/v1` (Cognito JWT authorizer); throttling |
| | `auth-api` (Lambda) | Sign-in, MFA, session refresh and sign-out, access requests |
| | `http-api` (Lambda) | Donations, intake, stock, claims, pickup, delivery, vans, shelters, demand, users, audit |
| 4 · Persistence | Amazon DynamoDB | Every record in one table; conditional transactions; audit; PITR |
| | DynamoDB Stream | Ordered feed of committed changes, the outbox for live updates |
| 5 · Scheduled | EventBridge Scheduler | Invokes the demand job hourly at :05 IST and the sweeper every minute |
| | `cold-wave-scheduled` (Lambda) | Forecast → tonight's need → cold-wave alert, under a fenced lease lock |
| | `release-expired-holds` (Lambda) | Returns stock from expired holds, exactly once |
| 6 · Realtime and notification | `events-publisher` (Lambda) | Turns stream records into allowlisted events |
| | AWS AppSync Events | WebSocket delivery to browsers (Cognito to subscribe, IAM to publish) |
| | Amazon SQS | Dead-letter queue for event batches that fail after retries |
| | Amazon SNS | Email alerts: cold-wave warnings and alarms |
| 7 · Security, deployment, observability | AWS IAM | One least-privilege role per function; GitHub OIDC roles for CI |
| | AWS Certificate Manager | TLS certificate for the API's custom domain |
| | Amazon CloudWatch | Logs (14 days, no IP addresses) and 10 alarms |
| | Amazon S3 | Private, versioned, encrypted OpenTofu state |
| External | Open-Meteo | Overnight forecasts, called only by the scheduled job |
| | OpenStreetMap, OSRM demo | Map tiles and planned-route geometry, called by the browser |

### Why this architecture

The workload is spiky and evening-heavy, and idle most of the day. A fully
serverless design (Lambda, DynamoDB on demand, API Gateway, AppSync Events)
costs almost nothing at rest, scales without capacity planning, and needs no
servers, patching or VPC. DynamoDB was chosen for its **conditional
transactions**: the overselling guarantee is enforced by the database itself,
not by application locks. A single-table design keeps every query a key or
index lookup, with no scans. The stream makes the database the source of
truth for live updates, so an event can never describe a write that failed.

### How a donation moves through the system

1. The centre manager submits a donation. The browser sends `POST /v1/...`
   with the access token. API Gateway's JWT authorizer validates the token.
2. `http-api` loads the caller's role and places from DynamoDB and checks the
   centre is theirs.
3. The batch is written as *pending* with its idempotency key. The intake
   check then moves accepted units into available stock in one conditional
   transaction, with a movement and an audit record.
4. The committed write appears on the DynamoDB Stream. `events-publisher`
   publishes an `inventory` event to AppSync Events, and every open dashboard
   re-reads within seconds.

### How inventory consistency is maintained

- **Conditions, not locks.** A claim succeeds only if `available >= quantity`
  and the van has free slots. The hold, counters, movement and audit record
  commit in one `TransactWriteItems` or not at all.
- **Idempotency.** The same request id returns the original result, so
  retries are safe.
- **Versioned edits.** Shelters, vans, needs and account places carry a
  version; a stale write gets 409.
- **Exactly-once release.** Each release is conditional on the hold's current
  state and quantity, so racing actors can't return stock twice. A strongly
  consistent re-read resolves mismatches.

### How scheduled weather processing works

EventBridge Scheduler invokes `cold-wave-scheduled` at :05 past every hour
(Asia/Kolkata). The job takes a lease lock with a fencing token. Every write
it makes is a transaction that re-checks the lock, so a paused worker can't
commit late. It fetches Open-Meteo once per shelter location, reuses
forecasts younger than 50 minutes, and writes a revisioned suggestion per
shelter. When a night within 72 hours is forecast at or below 8 °C, it sends
one SNS alert per night, marked as sent only after SNS accepts it. A partial
run throws, so Lambda retries it (up to 2 times); each hour's outcome is
recorded.

### How live updates are distributed

Only committed changes reach the stream. `events-publisher` maps each record
to a small event (ids, counts and statuses: no names, emails or PINs) on a
channel such as `/village/inventory`, and publishes with IAM. Browsers
subscribe over WebSocket with their Cognito token and treat each event as
"this changed": they re-read through the API with their own permissions. So
a push never grants more data than the API would.

### How failures, retries and monitoring are handled

| Failure | Handling |
|---|---|
| Event publish fails | Lambda retries from the failed record, bisecting the batch, up to 10 times or 1 hour; then the batch goes to the SQS dead-letter queue (alarmed). Screens also re-read on a timer |
| Demand run partial | Throws so Lambda retries (2 attempts); recorded per hour; alarm if it stops running |
| Sweeper fails | The next minute's run is the retry; an alarm fires if no run in 10 minutes |
| Transaction conflict on a lock item | Retried with jitter (up to 5 times), re-checking the lease |
| API errors | 500s never expose internals; alarms on function errors and API 5xx |
| Throttling | Browser retries reads only (twice, 0.4 s and 1.2 s); writes are never auto-retried |
| Invitation fails part-way | The new Cognito user is rolled back |

All 10 CloudWatch alarms notify the SNS topic, which emails the operations team.

### How the architecture can scale

Every component scales horizontally without servers. The practical limits
today are the account's Lambda concurrency limit (10, an increase requested
and pending) and the API stage throttle (25 requests per second). The next
step is to apply push payloads directly instead of re-reading, which removes
the main load multiplier (writes × open tabs). After that, DynamoDB on demand
and Lambda scale with traffic. See [section O](#o-cost-conscious-design-and-scalability).

---

## I. Maps, geography and the 3D village

**Geographic points.** Centres and shelters carry latitude and longitude. The
**map** (Leaflet with OpenStreetMap tiles) draws centres and shelters as
markers, coloured by shelter urgency, with clustering when zoomed out and
optional shortage rings. A legend explains every shape and line.

**Routes, not tracking.** Selecting a shelter or van shows its planned trip.
Road geometry comes from the public OSRM routing demo server; when that is
unavailable, a labelled straight-line estimate is drawn instead of an invented road. Every route is labelled *planned trip,
not tracked*, because vans carry no GPS and BlanketRun never invents a
position.

**Spatial context.** Forecasts are requested per shelter location, so the
map and the demand engine share the same coordinates. In the demonstration,
the illustrative locations are points in Delhi.

**The 3D village.** A React Three Fiber scene presents the same centres,
shelters, vans and runs as a winter village. It is built for people who
aren't logistics specialists:

- **Navigation:** orbit, zoom, presets (overview, centres, shelters,
  deliveries), search, and a directory with keyboard access.
- **Inspection:** selecting a building opens its stock, need and runs.
- **Day and night:** lighting follows the visitor's local clock through
  dawn, day, dusk and night.
- **Atmosphere:** snowfall is visual atmosphere, not a weather claim; the
  forecast drives only demand.
- **Graphics quality:** Auto, Low, Balanced and High levels. Rendering pauses
  in hidden tabs, and a text alternative is shown when WebGL is unavailable.
- **Live placement:** signed in, live records take stable building plots
  derived from their ids, so places never jump between refreshes.

BlanketRun does not integrate a GIS server or a geospatial database. It uses
point coordinates, open map tiles and a public routing service.

---

## J. Technology stack

| Layer | Technology | Why we chose it |
|---|---|---|
| Frontend | React 19, TypeScript, Vite, TanStack Start and Router | Prerendered static pages for fast loads on Amplify; type safety end to end |
| UI and visualisation | Tailwind CSS 4, lucide icons, zustand, three.js, React Three Fiber, drei, Leaflet | One small store for live and demonstration data; mature 3D and map libraries |
| Backend | TypeScript on AWS Lambda (Node.js 22, arm64) | Shared types with the web app; arm64 for price-performance |
| API | Amazon API Gateway HTTP API | Lower cost and latency than REST APIs; native JWT authorizer |
| Database | Amazon DynamoDB, single-table design | Conditional transactions for correctness; on-demand billing |
| Authentication | Amazon Cognito behind an in-house auth service (backend-for-frontend) | Branded sign-in, server-side sessions, no tokens in browser storage |
| Cloud infrastructure | OpenTofu | Open-source infrastructure as code, reviewed in pull requests |
| Event-driven processing | DynamoDB Streams, AWS AppSync Events, Amazon EventBridge Scheduler, Amazon SQS, Amazon SNS | Managed fan-out, scheduling and alerting with no servers |
| Monitoring | Amazon CloudWatch logs and alarms | Native to every service in use |
| Shared rules | `packages/domain` | One demand and supply calculation for browser and server |
| Testing and deployment | `bun test`, oxlint (type-aware), oxfmt, lefthook, Turborepo, GitHub Actions with OIDC | Fast checks locally and in CI; no long-lived cloud keys |

---

## K. AWS services, one by one

| Service | Contribution to BlanketRun |
|---|---|
| **AWS Amplify Hosting** | Hosts the prerendered web app on its CDN, with the custom domain and a managed certificate. CI builds the app and deploys it through a deploy-only IAM role |
| **Amazon Cognito** | The only user directory. Self-registration is off: accounts come from invitations or approved access requests. Five groups map to the five roles. Admins must enrol TOTP. Access tokens last 15 minutes |
| **Amazon API Gateway** | One HTTP API on a custom domain. `/auth/*` goes to `auth-api` and is throttled harder (5 requests per second). `/v1/*` goes to `http-api` behind a Cognito JWT authorizer. The stage allows 25 requests per second (burst 50), and its access log omits IP addresses |
| **AWS Lambda** | Five functions (Node.js 22, arm64): `http-api` and `auth-api` (512 MB, request-driven), `cold-wave-scheduled` (512 MB, hourly), `release-expired-holds` (256 MB, every minute), `events-publisher` (256 MB, stream-driven) |
| **Amazon DynamoDB** | One on-demand table with a secondary index, a stream, TTL for sessions and history, point-in-time recovery (35 days) and deletion protection. Every stock change is a conditional transaction |
| **Amazon EventBridge Scheduler** | Two schedules: the hourly demand run (time zone Asia/Kolkata) and the one-minute hold sweeper, with retry settings per function |
| **AWS AppSync Events** | One channel namespace for live updates. Browsers subscribe with Cognito; only the publisher's IAM role can publish |
| **Amazon SQS** | Dead-letter queue for event batches the publisher gives up on, kept for 14 days and alarmed |
| **Amazon SNS** | The operations alert topic: cold-wave warnings from the demand job and every CloudWatch alarm, delivered by email to confirmed subscribers |
| **Amazon CloudWatch** | Log groups for every function and the API (14-day retention), plus 10 alarms: function errors, API 5xx, schedules that stop, publisher lag, dead-letter queue |
| **AWS Certificate Manager** | DNS-validated TLS certificate for the API's custom domain |
| **AWS IAM** | A separate least-privilege role per function. GitHub OIDC roles for CI: plan-only on pull requests, apply and web deploy on `main`. No long-lived keys in GitHub |
| **Amazon S3** | Remote OpenTofu state: private, versioned and encrypted |

**Architecture and integration ownership.** The backend architecture (API
Gateway, the five Lambda functions, the auth service in front of Cognito,
EventBridge schedules, the stream-to-AppSync publisher, SNS alerting,
CloudWatch alarms, the API custom domain with its ACM certificate, and the
deploy role) was designed and integrated by **Sushant Kumar**. It builds on
the infrastructure foundation laid by **Yashraj Narke**: the OpenTofu state
backend, GitHub OIDC, the initial Cognito, DynamoDB and AppSync Events
resources, the CI workflows and Amplify hosting. See [section Q](#q-team-and-individual-contributions).

---

## L. Security and reliability engineering

| Control | Implementation |
|---|---|
| **Authentication** | Cognito behind `auth-api`; invite-only; TOTP required for admins |
| **Role-based authorization** | JWT authorizer on `/v1`; role, status and assigned places read from DynamoDB on every request, never trusted from the token |
| **Session handling** | Server-side sessions: an opaque id in an `HttpOnly; Secure; SameSite=Strict` cookie. The Cognito refresh token stays on the server; the 15-minute access token lives in browser memory only |
| **Token refresh** | Renewed shortly before expiry; sign-out revokes the session on the server |
| **Conditional writes** | Every stock and reservation change is conditional; transactions are all-or-nothing |
| **Reservation locking and expiry** | Holds are records with an expiry, released by condition, never by TTL; scheduled jobs use fenced lease locks |
| **PIN hashing and lockout** | scrypt (N=2¹⁷) with a per-PIN salt and constant-time comparison; 5 wrong PINs per caller or 20 per shelter in 15 minutes locks out |
| **Request throttling** | API 25 rps (burst 50); `/auth` 5 rps; per-network limits on sign-in (90 per 15 minutes), password reset (10 per hour) and access requests |
| **CSRF and CORS** | `/auth` requires a custom header and an allowed origin; CORS allows only the site |
| **PII minimisation** | Logs and audit hold ids and counts, not emails or PINs; no IP addresses in access logs; the audit view strips anything that looks like an email or secret |
| **Live event security** | Allowlisted event fields only; subscribe requires a Cognito token; publish requires IAM |
| **Dead-letter handling** | Failed event batches go to SQS after 10 retries; an alarm fires on the first message |
| **CloudWatch alarms** | 10 alarms on errors, 5xx, missing scheduled runs and publisher lag, all to SNS email |
| **Retry strategies** | Browser retries reads only; demand job retried by Lambda; transaction conflicts retried with jitter; writes never auto-retried |
| **Auditability** | Append-only audit records for 400 days; every stock change writes a movement in the same transaction |
| **Repository hygiene** | No secrets in the repository or its history; CI uses OIDC; infrastructure state is in a private bucket |
| **Demonstration isolation** | Shown only after a confirmed sign-out; no API calls; cleared before live data loads |

---

## M. Testing and validation

### Automated tests (run on every pull request in CI)

| Suite | Tests | Result | Covers |
|---|---|---|---|
| API (`apps/api`) | 169 | All pass | Routes, permissions per role, concurrency races, idempotency, holds and expiry, lease locks and fencing, sign-in flows, audit |
| Web (`apps/web`) | 116 | All pass | Live and demonstration switching, session and network-error handling, formatting, production-copy checks |
| Domain (`packages/domain`) | 43 | All pass | Demand policy, supply gap, reservation rules |
| **Total** | **328** | **All pass** | |

Type checking, lint (oxlint, type-aware), formatting and the production build
also pass in CI. The API tests run against an in-memory DynamoDB that
implements condition expressions and transactions, so concurrency is tested
for real races without AWS. They don't exercise DynamoDB throttling or
index propagation delay.

**Concurrency and inventory tests** include 20 volunteers racing for 10
blankets (exactly 3 claims of 3 succeed); cancel, expiry and a second sweeper
racing (stock returned once); and a stale-copy release that must use the
current quantity.

### Browser validation

| Run | Environment | Result |
|---|---|---|
| Acceptance test, 16 checks across every role | **Live production** (AWS), real accounts created for the test and deleted afterwards | All pass: sign-in and TOTP, role menus, place changes, suspension, vans, audit filters, donation → intake (stock 15 → 18), stale save refused, PIN set, claim → cancel, collect → wrong PIN refused → deliver, cross-volunteer isolation, viewer refused, live update in 4–9 s, network loss and recovery |
| Public demonstration | Production build served locally with the API intercepted, desktop 1440 px and phone 390 px | All 10 pages labelled, no overflow or console errors; a demo claim made no API call; a network failure showed an error and no demo data |

### Live AWS validation

- The hourly demand job runs in production and records `SUCCEEDED` per hour.
  A manual run after the conflict-retry fix succeeded with 0 failures.
- All 10 alarms reported `OK` after deployment, and alert emails reach
  confirmed subscribers.
- API checks against production: no token → 401; missing CSRF header → 403;
  foreign origin → 403.

Not verified: 3D rendering on real phones (tested in headless emulation
only), and sustained load beyond the current concurrency limit.

---

## N. Impact and measurable outcomes

BlanketRun has not yet been used in a real relief operation. **No
beneficiary, donation or delivery figures are claimed.**

### How it can improve relief coordination

- **Inventory visibility** replaces phone calls with one trusted figure per
  centre, so coordinators stop sending volunteers to empty shelves.
- **Weather-aware demand** moves preparation earlier. A cold night 48 hours
  away triggers an alert and a projected shortfall, leaving time for a
  collection drive.
- **Structured volunteer workflows** give every run an owner, a time limit
  and a confirmed end, so nothing stays "in transit" indefinitely.
- **Digital records** (movements, decisions with history, a 400-day audit
  log) let organisers show partners and donors where items went.

### Verified engineering outcomes

| Outcome | Evidence |
|---|---|
| Full chain from donation to PIN-confirmed delivery runs in production | Live acceptance test, every step passing |
| Stock cannot be oversold or double-released | Concurrency tests and transaction design |
| Changes reach other users' screens within seconds | 4–9 s measured in production |
| The demand job runs unattended every hour | Per-hour run records in production |
| Failures are visible | 10 alarms routed to email; dead-letter queue |

### Demonstration figures (illustrative)

The public demonstration shows fictional shelters (for example "Pinecrest
Hearth Shelter, 54 people tonight"), centres, volunteers and a scripted cold
wave. **These figures are illustrative.** They describe no real place or
person and exist only to show how the product behaves.

### How a pilot would measure impact

Units delivered per shelter per night; time from cold-wave alert to delivery;
uncovered need at nightfall; and holds that expired uncollected (a signal of
volunteer shortage). The data model already records all four.

---

## O. Cost-conscious design and scalability

- **Serverless, pay-for-use.** Lambda, API Gateway, DynamoDB on demand,
  AppSync Events and SNS bill per request or message. Nothing runs between
  requests: no servers, containers, NAT gateways or provisioned capacity.
- **Low-cost choices.** HTTP API instead of REST API; arm64 Lambda; 14-day
  log retention; forecasts cached per location; no table scans; one table.
- **Cost drivers.** API requests and Lambda time (most of the bill at scale),
  AppSync event deliveries, DynamoDB reads, and CloudWatch log ingestion.
- **Actual spend** during development and launch has been a few cents a
  month. A monthly AWS Budget with email alerts guards against surprises.
  Usage beyond free tiers and credits is billed normally; the system is not
  free by design.

| Estimated monthly cost (list prices, stated assumptions) | |
|---|---|
| Demonstration (a few open tabs) | about $1 |
| About 100 active users | about $18 |

Estimates, not bills. The assumptions are in [`docs/launch.md`](../docs/launch.md#12-cost).

**Concurrency and scale.** The account's Lambda concurrency limit is
currently **10**, shared by all five functions. An increase has been
requested from AWS and is **pending**. The browser keeps at most 2 requests
in flight per tab, spreads push-triggered re-reads over 4 seconds and retries
throttled reads, which comfortably serves a demonstration and small teams.
Scaling to several hundred active users needs the concurrency increase and
one planned change: applying push events directly instead of re-reading,
which removes the writes × open-tabs multiplier.

---

## P. Deployment and project links

| | |
|---|---|
| Live application | https://blanket-run.antiroot.tech |
| GitHub repository | https://github.com/rsk807/AWS_BlanketRun |
| Demo video | [https://www.youtube.com/watch?v=Cs3y2GBKit0](https://www.youtube.com/watch?v=Cs3y2GBKit0) |

<p align="center">
  <a href="https://www.youtube.com/watch?v=Cs3y2GBKit0"><img src="https://img.youtube.com/vi/Cs3y2GBKit0/hqdefault.jpg" alt="Watch the BlanketRun demo video on YouTube" width="560"></a>
  <br><sub>Demo video (YouTube)</sub>
</p>

### Deployment architecture

```mermaid
flowchart LR
  pr[Pull request] --> ci["CI: format, lint, typecheck,<br/>328 tests, build, tofu plan"]
  ci --> review[Review] --> merge[Merge to main]
  merge --> infra["Infra workflow: tofu apply<br/>(serialised, OIDC role)"]
  merge --> web["Web workflow: build,<br/>deploy to Amplify (OIDC role)"]
  infra --> aws[(AWS ap-south-1)]
  web --> aws
```

Every change goes through a reviewed pull request. CI checks it, and merging
to `main` applies the infrastructure and deploys the site. Nobody applies
infrastructure by hand.

### Screenshots (from the live product's public demonstration, illustrative data)

| Dashboard | 3D village |
|---|---|
| ![Dashboard: tonight's operations with stock, demand and deliveries](assets/screenshots/dashboard.jpg) | ![3D winter village with centres, shelters and a critical shelter label](assets/screenshots/village-3d.jpg) |
| **Live map** | **Shelters and demand** |
| ![Map of illustrative centres and shelters in Delhi with planned routes](assets/screenshots/map.jpg) | ![Shelter demand with a cold-wave forecast and per-item decisions](assets/screenshots/shelters-demand.jpg) |
| **Volunteers and dispatch** | **Phone** |
| ![Volunteer dispatch with stock claims](assets/screenshots/volunteer-dispatch.jpg) | <img src="assets/screenshots/mobile-dashboard.jpg" alt="Dashboard on a phone" width="220"> |

### Implementation references

| Topic | Document |
|---|---|
| Operations runbook: status, monitoring, quotas, backup, acceptance test | [`docs/launch.md`](../docs/launch.md) |
| API routes, single-table design, guarantees | [`docs/backend.md`](../docs/backend.md) |
| Web app: pages, live data, 3D village, accessibility | [`docs/web.md`](../docs/web.md) |
| Sign-in and session design | [`docs/security/auth-design.md`](../docs/security/auth-design.md) |
| Infrastructure and IAM | [`docs/infra-backend.md`](../docs/infra-backend.md) |

---

## Q. Team and individual contributions

**Team Beyond Bytes.** The handles below are the team's submission handles.
GitHub accounts are listed where commits exist in the repository.

| Member | Team handle | GitHub |
|---|---|---|
| Sushant Kumar | @sushantkumar_807 | [rsk807](https://github.com/rsk807) |
| Yashraj Narke | @yashrajn | [yashraj-n](https://github.com/yashraj-n) |
| Ashish Sharma | @ashishsharma_9925 | none |
| Vanshika Kaushal | @vanshikakaushal_03 | none |

### Sushant Kumar: application, backend and AWS architecture

Author of most of the codebase (about 118 commits).

- **Web application:** role dashboards, the operations workspace, the
  Leaflet map, the 3D winter village, guided tours, accessibility and the
  public demonstration mode.
- **Backend:** the Lambda API, the sign-in service in front of Cognito,
  concurrency-safe inventory and reservation transactions, the hold sweeper,
  the cold-wave demand job with lease locks, handover PINs, and the
  live-update publisher.
- **Domain rules:** `packages/domain` (demand policy, supply gap, reservations).
- **AWS architecture and integration:** API Gateway, the five Lambda
  functions, invite-only Cognito with TOTP for admins, EventBridge schedules,
  DynamoDB Streams to AppSync Events, SNS alerts, CloudWatch alarms, the API
  custom domain with ACM, and the Amplify deploy role, all in OpenTofu.
- **Launch:** production acceptance testing, operations runbook and documentation.

### Yashraj Narke: infrastructure foundation and delivery pipeline

Author of the project's foundation (21 commits).

- **Repository foundation:** Turborepo monorepo, oxlint, oxfmt, lefthook
  git hooks, the review checklist (`REVIEW.md`) and the pull-request rules
  (`AGENTS.md`).
- **Infrastructure foundation (OpenTofu):** the encrypted state bucket,
  GitHub OIDC trust for CI, and the initial Cognito, DynamoDB and AppSync
  Events resources.
- **CI/CD:** the CI, infrastructure and web-deployment GitHub Actions workflows.
- **Hosting:** Amplify hosting on the custom domain, including the redirect
  from the default Amplify address.
- **Early UI scaffolding** for the first version of the interface.
- Subscribed to production operations alerts.

### Ashish Sharma: research and project leadership

Contributions outside the codebase, as recorded by the team.

- **Leadership:** team coordination, planning and keeping the project on
  track through to submission.
- **Research:** the winter-relief problem space, covering how donations,
  shelters and volunteers are coordinated today and where the gaps are.
  This shaped the problem statement and scope.

### Vanshika Kaushal: research and operations

Contributions outside the codebase, as recorded by the team.

- **Research:** stakeholder needs across donors, collection centres, shelters
  and volunteers, which informed the roles and workflows.
- **Leadership:** shared team coordination and presentation of the project.
- **Operations:** a confirmed recipient of the production operations alerts
  (cold-wave warnings and system alarms via Amazon SNS).

### Shared team achievements

A working, deployed relief-coordination platform, and the product decisions
behind it: honest data labelling, PIN-confirmed delivery, and suggestions
that keep the shelter manager in control.

---

## R. Limitations and future scope

| Limitation | Practical next step |
|---|---|
| **Capacity is bounded** by the account's Lambda concurrency limit of 10, and each push event makes every open tab re-read | Raise concurrency once AWS approves; apply push payloads directly, re-reading only the changed record |
| **No live vehicle tracking**: vans have no GPS, so the map shows planned routes only | Consent-based location sharing for volunteers, or telematics for vans |
| **Notifications are email only**, for the operations team; account email uses Cognito's default sender | Move to Amazon SES; add SMS or push notifications for urgent volunteer runs |

Beyond these: a pilot with one city's relief partners to measure the
outcomes in [section N](#n-impact-and-measurable-outcomes), and per-city
demand policies for multi-city use.

---

## S. Conclusion

A blanket matters only if it reaches someone before the cold does.
BlanketRun turns scattered donations, uncertain demand and phone-call
coordination into a single, correct picture that is forecast-aware and
accountable from shelf to shelter. Technology can't replace the people
who carry relief through a winter night. It can make sure their effort goes
where it is needed, when it is needed.

<p align="center"><sub><strong>BlanketRun</strong> · Team Beyond Bytes · WeMakeDevs × AWS Winter Hacks · <a href="https://blanket-run.antiroot.tech">blanket-run.antiroot.tech</a></sub></p>
