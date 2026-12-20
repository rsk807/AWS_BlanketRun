# Blanket Run

Winter relief logistics: get donated blankets and jackets from collection
centres to night shelters before the cold arrives. Shelter managers see how
much tonight's weather means they need, volunteers claim and deliver stock,
and every count stays correct when many people act at once.

- **Live:** https://blanket-run.antiroot.tech (API: `https://api.blanket-run.antiroot.tech`)
- **Region:** AWS ap-south-1 (Mumbai), serverless, on-demand billing

## What it does

| Area | Implemented |
|---|---|
| Weather-driven demand | An hourly job reads the overnight forecast (Open-Meteo) for every shelter and suggests tonight's blankets and jackets from occupancy and temperature. The shelter manager accepts, edits or rejects it |
| Donations and stock | Centre managers record donations, then an intake quality check; only accepted units become available stock |
| Reservations and delivery | A volunteer claims stock for a shelter (a 15-minute hold), collects it at the centre and delivers it with the shelter's handover PIN. Unclaimed holds release themselves |
| Concurrency safety | Stock moves are DynamoDB transactions with conditions, so two volunteers can't take the same last blanket; writes are idempotent and versioned (stale screens get "changed by someone else", never a silent overwrite) |
| Operations | Admins invite people, approve volunteer sign-ups, assign managers to shelters or centres, take vans out of service, and read a 400-day audit log |
| Live view | Dashboards, a geographic map and a 3D village update within seconds through push events (AppSync Events) |
| Roles | Platform admin, collection centre manager, shelter manager, volunteer, operations viewer. The API enforces every permission |

Not implemented (and never shown as if it were): live vehicle GPS, SMS or
push notifications, and a native mobile app. See
[docs/launch.md](docs/launch.md#16-known-limitations-not-done).

## Architecture

```
Browser ─▶ Amplify (static, prerendered React + 3D village)
        ─▶ API Gateway HTTP API ─▶ Lambda (http-api, auth-api) ─▶ DynamoDB (single table)
                                                   └─▶ Cognito (sign-in, TOTP for admins)
        ◀─ AppSync Events ◀─ Lambda (events-publisher) ◀─ DynamoDB stream
EventBridge Scheduler ─▶ Lambda (cold-wave hourly, hold sweeper every minute)
CloudWatch alarms ─▶ SNS email
```

Security in brief: refresh token in an httpOnly cookie and the access token
(15 minutes) in memory only; CSRF header and origin checks on sign-in routes;
server-side role and place checks on every write; per-network limits on
sign-in, password reset and sign-up; no emails or PINs in logs or audit
entries. Details: [docs/security/auth-design.md](docs/security/auth-design.md).

**Capacity today.** This AWS account's Lambda concurrency limit is **10**
(the new-account default). The browser limits how many requests each tab
sends at once and retries throttled reads, which is enough for a demo and
small teams. An increase to 1,000 has been requested from AWS and is
**pending approval**; until then, heavy simultaneous use may see brief
throttling.

## Repository

Bun workspaces and Turborepo.

| Path | What |
|---|---|
| `apps/web` | Web app (Vite, TanStack Start, React Three Fiber) |
| `apps/api` | Lambda handlers, data access, scheduled jobs |
| `packages/domain` | Shared rules: demand calculation, reservations, supply gap |
| `infra/` | OpenTofu for every AWS resource |
| `docs/` | Runbook, backend, web and security documentation |

```bash
bun install          # dependencies and git hooks
bun run dev          # web app locally (sample scenario, no AWS needed)
bun run test         # unit and integration tests
bun run typecheck && bun run lint && bun run fmt:check
```

Changes go through pull requests; CI checks them, applies `infra/` and deploys
the site on merge to `main`. Rules for contributors are in
[AGENTS.md](AGENTS.md) and [REVIEW.md](REVIEW.md).

## Documentation

- [docs/launch.md](docs/launch.md): status, deployment, roles, workflows,
  monitoring, quotas, cost, demo walkthrough and known limitations
- [docs/backend.md](docs/backend.md): API, data model and guarantees
- [docs/web.md](docs/web.md): pages, live data and the 3D village
- [docs/security/auth-design.md](docs/security/auth-design.md): sign-in design
- [docs/infra-backend.md](docs/infra-backend.md): infrastructure
