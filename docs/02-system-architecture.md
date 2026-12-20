# 2. System architecture

[Docs index](README.md) · Previous: [Project vision](01-project-vision.md) ·
Next: [Technical implementation](03-technical-implementation.md)

Blanket Run is a static web app backed by a serverless API in AWS
ap-south-1 (Mumbai). All infrastructure is defined in OpenTofu (`infra/`).

## Components

```mermaid
flowchart TB
  user([Browser])
  amp["Amplify Hosting<br/>static prerendered app"]
  subgraph API["API Gateway HTTP API (custom domain)"]
    authR["/auth routes<br/>CSRF header + origin check"]
    v1R["/v1 routes<br/>JWT authorizer"]
  end
  authL["Lambda auth-api"]
  httpL["Lambda http-api"]
  cog["Cognito user pool"]
  ddb[("DynamoDB table<br/>+ stream")]
  pubL["Lambda events-publisher"]
  dlq[["SQS dead-letter queue"]]
  appsync["AppSync Events<br/>namespace: village"]
  sch["EventBridge Scheduler"]
  coldL["Lambda cold-wave-scheduled"]
  sweepL["Lambda release-expired-holds"]
  meteo[("Open-Meteo")]
  cw["CloudWatch alarms"]
  sns["SNS alerts topic"]

  user --> amp
  user --> authR --> authL
  user --> v1R --> httpL
  authL --> cog
  authL --> ddb
  httpL --> ddb
  httpL -->|invitations| cog
  ddb -->|stream| pubL --> appsync
  pubL -.-> dlq
  appsync -->|push| user
  sch -->|hourly :05 IST| coldL
  sch -->|every minute| sweepL
  coldL --> meteo
  coldL --> ddb
  coldL -->|cold-wave alert| sns
  sweepL --> ddb
  cw --> sns
```

| Component | Responsibility |
|---|---|
| Web app (`apps/web`) | Prerendered React pages, the 3D village and map, role dashboards |
| `auth-api` | Sign-in, MFA, password reset, access requests, session refresh and sign-out (a backend-for-frontend in front of Cognito) |
| `http-api` | Every `/v1` data route: stock, intake, reservations, shelters, demand, vans, users, audit |
| `cold-wave-scheduled` | Hourly: reads forecasts, writes demand suggestions, sends cold-wave alerts |
| `release-expired-holds` | Every minute: returns stock from expired 15-minute holds |
| `events-publisher` | Turns committed DynamoDB changes into push events |
| `packages/domain` | Pure rules shared by browser and API (demand, supply gap, reservations) |

## Request path

1. The browser loads static pages from Amplify.
2. On load it calls `POST /auth/refresh`. A valid session cookie returns a
   15-minute access token, held in memory only.
3. Data calls go to `/v1/...` with that token. API Gateway's JWT authorizer
   checks it; `http-api` then loads the caller's role and places from
   DynamoDB and checks the action against them.
4. Writes are DynamoDB transactions with conditions. When one commits, the
   table stream feeds `events-publisher`, which pushes a small event to
   AppSync Events. Open dashboards receive it and re-read their data.

## Signed out: the public demonstration

```mermaid
stateDiagram-v2
  [*] --> Checking: page load
  Checking --> Live: session restored (active account)
  Checking --> Demonstration: confirmed signed out
  Checking --> ConnectionError: auth service unreachable
  Demonstration --> Live: sign in (demo data cleared first)
  Live --> Demonstration: sign out
  Live --> Live: API error (shown as an error, never replaced)
```

- The demonstration dataset (`apps/web/src/data/initial-village.ts`) and its
  simulation run entirely in the browser. They make no API calls and write
  nothing anywhere.
- It is shown only after the session check confirms there is no session. If
  the auth service can't be reached, the page shows a connection error
  instead, so a signed-in operator never sees illustrative data in place of
  live data.
- Every page carries the "Interactive demonstration" label and an
  explanation that nothing in it is real.
- Signed-out visitors can't reach any `/v1` data; the admin page is never
  offered to them.

## Live updates

The DynamoDB stream is the outbox, so only committed changes are published.
Payloads are allowlisted (ids, counts and statuses, nothing personal). Failed
batches are retried, then parked in an alarmed dead-letter queue. Screens also
re-read on a timer, so a lost push delays an update; it never loses data.

## Scheduled work

Both jobs take a lease lock with a fencing token in DynamoDB, so two runs can
never commit at once. The hold sweeper is also safe without the lock,
because each release is conditional.

More detail: [backend.md](backend.md), [web.md](web.md).

Next: [Technical implementation](03-technical-implementation.md)
