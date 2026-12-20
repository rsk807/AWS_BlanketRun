# 3. Technical implementation

[Docs index](README.md) · Previous: [System architecture](02-system-architecture.md) ·
Next: [AWS infrastructure](04-aws-infrastructure.md)

## Repository

Bun workspaces and Turborepo:

| Path | Contents |
|---|---|
| `apps/web` | React 19 app: TanStack Start (prerendered), zustand store, React Three Fiber village, Leaflet map |
| `apps/api` | Lambda handlers (`src/handlers`), routes, data access (`src/store`), scheduled jobs, tests |
| `packages/domain` | Demand policy, supply gap, reservations: pure functions with their own tests |
| `infra` | OpenTofu for every AWS resource |

## Data model

One DynamoDB table with a generic `pk`/`sk` and one index (`gsi1`). Every
list is a key or index query; nothing scans the table. The main records:

| Record | Key | Notes |
|---|---|---|
| User profile and places | `USER#sub` / `PROFILE`, `SCOPE#...` | Role and status come from here, never from the token |
| Shelter | `SHELTER#id` / `PROFILE` | Occupancy, stock, inbound counters, PIN hash, `version` |
| Tonight's need | `SHELTER#id` / `NEED#day` | Suggestion, decisions and revision history |
| Centre stock | `CENTRE#id` / `ITEM#type` | `available`, `held`, `collected`, `delivered`, `version` |
| Donation batch | `CENTRE#id` / `INTAKE#id` | Pending until the quality check |
| Reservation | `RES#requestId` / `RES` | Held, collected, delivered, cancelled or released |
| Van | `VEHICLE#id` / `PROFILE` | Free cargo slots and status |
| Audit | `AUDIT#day` / `iso#ref#action` | 400-day TTL |

Full table: [backend.md, single-table design](backend.md#single-table-design).

## Stock guarantees

- **No overselling.** A claim is one `TransactWriteItems` that checks
  available stock, the van's free slots and the reservation id, and writes
  the hold, the shelter's inbound counter, a movement and an audit record. If
  any condition fails, nothing is written. A test races 20 volunteers for 10
  blankets in threes: exactly 3 succeed.
- **Idempotency.** Each claim and donation carries a client-generated id. A
  retry returns the original result; reusing the id for different content
  is refused.
- **Holds expire exactly once.** The every-minute sweeper releases expired
  holds with conditional writes, so a cancel, an expiry and a second sweeper
  racing return the stock once. DynamoDB TTL is deliberately not used for
  this, because it deletes lazily.
- **Optimistic locking.** Shelters, vans, needs and account places carry a
  version; a stale edit gets 409 and the screen says someone else changed it.

## Demand engine

`packages/domain` turns a night-minimum forecast and occupancy into a target:

| Night minimum | Per person |
|---|---|
| above 15 °C | 1 blanket |
| 8–15 °C | 2 blankets |
| below 8 °C | 2 blankets + 1 jacket |

`additional = max(0, occupancy × perPerson − existing stock)`. The hourly job
fetches Open-Meteo once per shelter location (cached for 50 minutes), writes
a revisioned suggestion, and flags a cold-wave campaign when a night within
the next 72 hours is at or below the threshold (8 °C by default). The policy
is stored in the table and editable by an admin.

## Scheduled jobs

Each job takes a lease lock with a fencing token. Every write the demand job
makes includes a condition on that lock, so a worker that paused past its
lease can't commit anything. Runs are recorded per hour, and a partial run
is retried.

## Web app

- **Data store:** one zustand store holds centres, shelters, vans,
  reservations and events. Signed in, `services/live-sync.ts` fills it from
  the API and refreshes on push events and on a timer. Signed out, it holds
  the demonstration dataset.
- **Request discipline:** at most 2 API calls in flight per tab; push-triggered
  re-reads are spread over up to 4 seconds; only reads are retried (twice, on
  503 or 429). Writes are never retried automatically.
- **3D village:** React Three Fiber, with instanced trees, snowfall and time
  of day. It falls back to a text description when WebGL is unavailable.
- **Accessibility:** a skip link, keyboard-operable panels, a text
  alternative for the 3D scene, and status changes announced to screen
  readers.

## Testing

| Suite | Tests | What it covers |
|---|---|---|
| `apps/api` | 169 | Routes, permissions, concurrency, idempotency, holds, lease locks, sign-in flows, audit |
| `apps/web` | 116 | Live/demonstration switching, session handling, formatting, copy checks |
| `packages/domain` | 43 | Demand policy, supply gap, reservations |

The API tests run against an in-memory DynamoDB that implements condition
expressions and transactions, not against DynamoDB itself. Production
behaviour was checked separately in a browser acceptance run
([launch.md, section 9](launch.md#9-browser-acceptance-test-2026-12-20-production)).

Next: [AWS infrastructure](04-aws-infrastructure.md)
