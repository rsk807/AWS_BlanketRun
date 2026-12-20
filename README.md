<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/branding/blanket-run-primary.webp">
    <img src="apps/web/public/icon.png" alt="Blanket Run logo" width="160">
  </picture>
</p>

<h1 align="center">Blanket Run</h1>

<p align="center"><strong>Warmth where it's needed, before nightfall.</strong></p>

<p align="center">
  <a href="https://blanket-run.antiroot.tech">Live site</a> ·
  <a href="https://github.com/rsk807/AWS_BlanketRun">Repository</a> ·
  <a href="https://www.youtube.com/watch?v=Cs3y2GBKit0">Demo video</a> ·
  <a href="submission/README.md"><strong>Hackathon submission</strong></a> ·
  <a href="docs/README.md">Engineering docs</a>
</p>

Blanket Run coordinates winter relief. It moves donated blankets and jackets
from collection centres to night shelters, using the overnight forecast to
work out what each shelter needs, so that stock arrives before the cold does.

**Mission:** no shelter should run short on the coldest night because nobody
could see where the blankets were.

**Category:** humanitarian logistics and disaster relief, serverless on AWS.

**Hackathon:** WeMakeDevs × AWS Winter Hacks.

## Hackathon submission

Built for **WeMakeDevs × AWS Winter Hacks** by **team Beyond Bytes:** Sushant Kumar, Yashraj Narke, Ashish Sharma and
Vanshika Kaushal.

The complete submission dossier is **[submission/README.md](submission/README.md)**.
It covers the vision, the scope of work, the AWS solution architecture
diagram, every AWS service's role, security, testing, impact, cost and the
team's contributions. Start there to evaluate the project.

## Contents

1. [The problem](#the-problem)
2. [Our vision](#our-vision)
3. [What Blanket Run does](#what-blanket-run-does)
4. [How it works](#how-it-works)
5. [Architecture](#architecture)
6. [Tech stack](#tech-stack)
7. [AWS services](#aws-services)
8. [Security and reliability](#security-and-reliability)
9. [Impact](#impact)
10. [Cost and scalability](#cost-and-scalability)
11. [Getting started](#getting-started)
12. [Project structure](#project-structure)
13. [Screenshots and demo](#screenshots-and-demo)
14. [Limitations](#limitations)
15. [Contributors](#contributors)
16. [License](#license)

## The problem

When a cold wave arrives, night shelters fill up faster than donations reach
them. Blankets sit at one collection centre while a shelter across the city
runs out. Coordination usually happens over phone calls and spreadsheets:

- Nobody can see, in one place, which centre holds how much stock.
- Need is estimated by hand, often after the temperature has already dropped.
- Two volunteers can set off for the same last box while another shelter waits.
- A delivery leaves no record of whether it actually reached the shelter.

## Our vision

A single shared picture of winter relief: what is in stock, what each shelter
needs tonight, and who is bringing it. Shelter managers should spend the
evening caring for people, not chasing supplies. Volunteers should always know
which run matters most. Every count should stay correct when many people act
at once.

## What Blanket Run does

| Capability | What happens |
|---|---|
| **Donation intake** | Centre managers record donations. A quality check accepts or rejects each batch, and only accepted units become available stock |
| **Stock** | Per-centre stock of blankets and jackets, split into available, held, collected and delivered |
| **Reservations and concurrency** | A volunteer claims stock for a shelter as a 15-minute hold. Stock moves are conditional DynamoDB transactions, so two people can never take the same last blanket. Unclaimed holds release themselves |
| **Volunteer pickup and delivery** | The volunteer collects at the centre and completes the delivery with the shelter's handover PIN, which confirms the stock arrived |
| **Shelter demand** | Shelter managers record occupancy and stock. A suggested need for tonight is calculated from the forecast, and the manager accepts, edits or rejects it |
| **Weather-driven demand** | An hourly job reads the overnight forecast (Open-Meteo) for every shelter. A forecast cold night triggers a cold-wave alert to the operations team |
| **Role dashboards** | Platform admin, collection centre manager, shelter manager, volunteer and operations viewer each see the work that belongs to them. The API enforces every permission |
| **Live updates** | Dashboards, the map and the 3D village update within seconds through push events (AppSync Events) |
| **3D village and map** | A 3D winter village and a geographic map show centres, shelters, vans and routes. Vans have no GPS, so the map shows planned routes, not live positions |
| **Administration** | Invitations, access-request approval, role and place assignment, vans in and out of service, and a 400-day audit log |
| **Public demonstration** | Signed-out visitors can try the whole interface on an illustrative dataset that runs in their browser. It is labelled on every page and never touches live data |

## How it works

1. A centre manager records a donation, and the intake check makes the
   accepted units available.
2. Every hour, a scheduled job reads the overnight forecast for each shelter
   and calculates tonight's suggested blankets and jackets from occupancy and
   temperature.
3. The shelter manager reviews the suggestion and approves the need.
4. A volunteer claims stock from a centre for that shelter. The stock is held
   for 15 minutes in one transaction.
5. The volunteer collects the stock and delivers it, and the shelter's
   handover PIN confirms the delivery.
6. Every change is pushed to open dashboards, and admin actions are written
   to the audit log.

```mermaid
flowchart LR
  subgraph Public["Signed out: public demonstration"]
    D1["Illustrative dataset<br/>in the browser"] --> D2["Simulated claims,<br/>deliveries and weather"]
  end
  subgraph Live["Signed in: live operations"]
    A[Donation recorded] --> B[Intake check]
    B --> C[Available stock]
    W[Hourly forecast] --> N[Suggested need]
    N --> M[Manager approves need]
    C --> R["Volunteer claims<br/>15-minute hold"]
    M --> R
    R --> P[Collected at centre]
    P --> V["Delivered with<br/>shelter PIN"]
  end
  Public -. "Sign in" .-> Live
```

The demonstration and live operations never share data. The demonstration
makes no API calls, and signing in clears it before any live data loads.

## Architecture

```mermaid
flowchart TB
  user([Browser])
  subgraph Edge["Hosting and sign-in"]
    amp["AWS Amplify Hosting<br/>prerendered React app + 3D village"]
    cog["Amazon Cognito<br/>user pool, TOTP for admins"]
  end
  subgraph API["API"]
    apigw["API Gateway HTTP API<br/>custom domain, ACM certificate,<br/>JWT authorizer, throttling"]
    http["Lambda: http-api"]
    auth["Lambda: auth-api"]
  end
  subgraph Data["Data"]
    ddb[("DynamoDB<br/>single table, PITR,<br/>deletion protection")]
  end
  subgraph Async["Scheduled and event-driven"]
    sched[EventBridge Scheduler]
    cold["Lambda: cold-wave-scheduled<br/>hourly"]
    sweep["Lambda: release-expired-holds<br/>every minute"]
    pub["Lambda: events-publisher"]
    dlq[["SQS dead-letter queue"]]
  end
  subgraph Realtime["Live updates"]
    appsync[AWS AppSync Events]
  end
  subgraph Ops["Operations"]
    cw[CloudWatch logs and alarms]
    sns["SNS alerts topic<br/>email"]
  end
  meteo[("Open-Meteo<br/>forecast API")]

  user --> amp
  user -->|"/auth"| apigw
  user -->|"/v1 + access token"| apigw
  apigw --> auth
  apigw --> http
  auth --> cog
  auth --> ddb
  http --> ddb
  http --> cog
  sched --> cold
  sched --> sweep
  cold --> meteo
  cold --> ddb
  cold --> sns
  sweep --> ddb
  ddb -->|stream| pub
  pub --> appsync
  pub -.->|failed batches| dlq
  appsync -->|push events| user
  http --> cw
  cw --> sns
```

Details, with the full AWS architecture diagram: [submission/README.md, section H](submission/README.md#h-system-architecture).

## Tech stack

| Layer | Technology |
|---|---|
| Web app | React 19, TypeScript, Vite, TanStack Start and Router (prerendered static pages), Tailwind CSS 4, zustand |
| 3D and map | three.js, React Three Fiber and drei; Leaflet with OpenStreetMap tiles |
| API | TypeScript on AWS Lambda (Node.js 22, arm64), AWS SDK for JavaScript v3 |
| Shared rules | `packages/domain`: demand calculation, reservations and supply gap, shared by the browser and the API |
| Infrastructure | OpenTofu, applied by GitHub Actions through OIDC (no long-lived keys in CI) |
| Tooling | Bun workspaces, Turborepo, oxlint (type-aware), oxfmt, lefthook git hooks, `bun test` |

## AWS services

Everything runs in ap-south-1 (Mumbai).

| Service | Role in Blanket Run |
|---|---|
| **AWS Amplify Hosting** | Serves the prerendered web app over its CDN on the custom domain, with a managed certificate |
| **Amazon Cognito** | User pool for sign-in. Admins create accounts (no open self-registration), and admins must use TOTP |
| **Amazon API Gateway (HTTP API)** | `/auth` and `/v1` routes, a JWT authorizer on `/v1`, stage throttling and access logs |
| **AWS Lambda** | Five functions: `http-api`, `auth-api`, `cold-wave-scheduled`, `release-expired-holds` and `events-publisher` |
| **Amazon DynamoDB** | One on-demand table for every record, with conditional transactions, a stream, TTL, point-in-time recovery and deletion protection |
| **Amazon EventBridge Scheduler** | Runs the hourly demand job and the one-minute hold sweeper |
| **AWS AppSync Events** | Pushes change events to open dashboards |
| **Amazon SQS** | Dead-letter queue for live-update batches that fail |
| **Amazon SNS** | Email alerts for alarms and cold-wave warnings |
| **Amazon CloudWatch** | Function and API logs with 14-day retention, and 10 alarms on errors, missed schedules and publishing lag |
| **AWS Certificate Manager** | TLS certificate for the API's custom domain |
| **AWS IAM** | One least-privilege role per function, and GitHub OIDC roles for CI |
| **Amazon S3** | Encrypted, versioned, private bucket for the OpenTofu state |

More: [submission/README.md, section K](submission/README.md#k-aws-services-one-by-one).

## Security and reliability

- **Sessions:** server-side. The browser holds only an opaque session id in
  an httpOnly cookie, and the Cognito refresh token stays in DynamoDB. The
  access token (15 minutes) is kept in memory, never in localStorage or
  sessionStorage.
- **Authorization on the server:** every `/v1` route passes a JWT authorizer,
  and every write checks the caller's role and assigned places. Hiding a
  button is never the only guard.
- **Browser protections:** sign-in routes need a CSRF header and an allowed
  origin, and CORS allows only the site.
- **Abuse limits:** per-network limits on sign-in, password reset and access
  requests, on top of API throttling.
- **Correct counts under contention:** conditional transactions for stock,
  versioned updates (a stale screen gets "changed by someone else", never a
  silent overwrite) and idempotency keys for donations and claims.
- **Privacy:** logs and audit entries carry ids and counts, not emails or
  PINs, and the API access log stores no IP addresses.
- **Recoverability:** point-in-time recovery (35 days), deletion protection,
  a lease lock and per-hour run records for scheduled jobs, and a dead-letter
  queue for live updates.
- **An isolated demonstration:** it runs only in the browser, and only after
  the visitor is confirmed signed out. A network error never replaces live
  data with demonstration data.

More: [submission/README.md, section L](submission/README.md#l-security-and-reliability-engineering).

## Impact

Blanket Run has not yet been used in a real relief operation, so this section
reports engineering outcomes, not beneficiaries.

- The full workflow runs in production: intake, demand, claim, collection,
  PIN-confirmed delivery and audit.
- 328 automated tests (API 169, web 116, domain 43) cover the rules that
  matter on a cold night, including racing claims for the last unit, stale
  edits, expired holds and permission boundaries.
- A browser acceptance run against production covered every role's workflow.
  See [docs/launch.md](docs/launch.md#9-browser-acceptance-test-2026-12-20-production).

The numbers in the public demonstration (shelters, people, blankets) are
**illustrative** and describe no real place or person. More:
[submission/README.md, section N](submission/README.md#n-impact-and-measurable-outcomes).

## Cost and scalability

Everything is serverless and billed on demand, so cost follows use. Actual
usage so far has cost a few cents a month. The figures below are estimates
from list prices and stated assumptions, not bills:

| Scale | Estimated monthly cost |
|---|---|
| Demonstration (a few open tabs) | about $1 |
| About 100 active users | about $18 |

**Today's limits.** The AWS account's Lambda concurrency limit is **10**
(the new-account default), shared by all five functions. The browser limits
its own request rate and retries throttled reads, which is enough for a
demonstration and small teams. An increase has been requested from AWS and
is **pending, not granted**. Serving several hundred active users would need
that increase, plus the planned change to apply push updates directly instead
of re-reading. Details:
[docs/launch.md](docs/launch.md).

## Getting started

Requirements: [Bun](https://bun.sh) 1.4 or later.

```bash
bun install      # dependencies and git hooks
bun run dev      # web app on http://localhost:3000, demonstration data, no AWS needed
bun run test     # all tests
bun run typecheck && bun run lint && bun run fmt:check
```

To build the web app against a deployed API, set these at build time. Never
commit real values:

```bash
VITE_AUTH_MODE=cognito
VITE_API_BASE_URL=https://api.example.org   # your API's custom domain
```

Deploying the backend needs an AWS account and OpenTofu. See
[docs/launch.md](docs/launch.md).

## Project structure

```text
apps/
  web/              React app, 3D village, map and dashboards
  api/              Lambda handlers, data access, scheduled jobs, tests
packages/
  domain/           Shared rules: demand, reservations, supply gap
  typescript-config/
infra/              OpenTofu for every AWS resource
docs/               Project documentation (start at docs/README.md)
.github/workflows/  CI, infrastructure apply, web deploy
```

## Screenshots and demo

<p align="center">
  <a href="https://www.youtube.com/watch?v=Cs3y2GBKit0"><img src="https://img.youtube.com/vi/Cs3y2GBKit0/hqdefault.jpg" alt="Watch the BlanketRun demo video on YouTube" width="560"></a>
  <br><sub>Demo video (YouTube)</sub>
</p>

- Demo video: [https://www.youtube.com/watch?v=Cs3y2GBKit0](https://www.youtube.com/watch?v=Cs3y2GBKit0)
- Screenshots of the dashboard, 3D village, map, shelter demand, volunteer
  dispatch and phone layout:
  [submission/README.md, section P](submission/README.md#p-deployment-and-project-links)

To explore without an account, open the [live site](https://blanket-run.antiroot.tech)
signed out. Every page runs on the labelled demonstration dataset.

## Limitations

- **No live vehicle tracking.** Vans have no GPS; the map shows planned
  routes only.
- **Notifications are email only**, for the operations team. There are no
  SMS or push notifications for volunteers.
- **Capacity is bounded** by the account's Lambda concurrency limit of 10
  until AWS approves the requested increase.

## Contributors

Team **Beyond Bytes**:

- **Sushant Kumar** ([@rsk807](https://github.com/rsk807)): web app, 3D
  village, API, domain rules, AWS architecture and integration, documentation
- **Yashraj Narke** ([@yashraj-n](https://github.com/yashraj-n)): repository
  and OpenTofu infrastructure foundation, CI and deploy workflows, Amplify
  hosting, early UI scaffolding
- **Ashish Sharma**: research and project leadership
- **Vanshika Kaushal**: research, team coordination and operations alerts

Details: [submission/README.md, section Q](submission/README.md#q-team-and-individual-contributions).

## License

This repository has no license file yet. Until one is added, all rights are
reserved by the authors, and reuse needs their permission.
