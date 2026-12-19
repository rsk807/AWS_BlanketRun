# Web app (`apps/web`)

TanStack Start (React 19, Vite) prerendered to static HTML and hosted on
Amplify. Everything runs in the browser on a **sample dataset**: no backend,
database or AWS service is connected. Every page says so, and nothing is
presented as live data.

```bash
bun install
bun run --filter @blanketrun/web dev     # http://localhost:3000
bun run --filter @blanketrun/web build   # dist/client, all pages prerendered
bun run --filter @blanketrun/web test    # store and routing tests
```

## Pages

| Path | Page | What it is for |
|---|---|---|
| `/` | Overview | The one thing to act on, tonight's numbers, cold-wave alert, demand against supply |
| `/map` | Live map | Centres and shelters on OpenStreetMap, delivery routes, list view as the accessible alternative |
| `/village` | Village 3D | The same places as a navigable winter village, with search, camera views, zoom, layers |
| `/inventory` | Inventory | Stock by centre and lifecycle stage; intake quality checks before stock becomes available |
| `/shelters` | Shelters & demand | Tonight's requirement per shelter, accept / edit / reject, counts, history, mid-route changes |
| `/volunteer` | Volunteers & dispatch | Reserve stock, collect, hand over with the shelter PIN, notices, printable manifest |
| `/concurrency` | Concurrency lab | Step-by-step model of two volunteers claiming the same stock |
| `/activity` | Activity | Session log with filters |

The map and the 3D village share one selection. Pick a shelter in either and
switch views with **Village 3D | Geographic map**: the other view opens on the
same place.

## Data: what is sample, simulated or real

| Source | Kind | Notes |
|---|---|---|
| Centres, shelters, stock, volunteers, vans | Sample | `src/data/initial-village.ts`. Locations are sample points in Delhi |
| Weather | Sample | `src/services/demand-service.ts` builds a scripted forecast, labelled "Sample forecast (not live weather)" |
| Demand, urgency, cold wave | Calculated | `@blanketrun/domain` runs on the sample forecast and counts |
| Van movement | Simulated | Scripted runs in the 3D village. Vans have **no GPS**; the map shows planned routes only |
| Volunteer locations | Not shown | Shown only with consent; nobody in the sample has shared one |
| Map tiles | Real | OpenStreetMap standard tiles, with attribution |
| Road routes | Real when reachable | Public OSRM demo server through `RoutingProvider` (`src/services/routing.ts`); falls back to a labelled straight-line distance |

Map tiles and routing are the only network calls the app makes besides its own
files. OSM's tile policy and the OSRM demo server suit a demo, not heavy use:
switch providers before real traffic. Requests are cached and throttled.

## Demand calculation

`packages/domain` is pure TypeScript with no I/O. For each shelter it takes
tonight's forecast low (18:00 to 08:00 shelter time) and applies:

| Night low | Blankets per person | Jackets per person |
|---|---|---|
| above 15°C | 1 | 0 |
| 8 to 15°C | 2 | 0 |
| below 8°C | 2 | 1 |

Required = occupancy × per person. Suggested = required − stock on hand, never
below 0. A shelter's decision (accept, edit, reject) is never overwritten by a
later suggestion; a changed suggestion is flagged instead. Cold weather alone
never makes a shelter critical: urgency also depends on how much of the need
is not yet covered.

## Hosting notes

- Unknown paths: Amplify rewrites them to `/index.html`. An inline script in
  `src/lib/site.ts` sends them to the prerendered `/not-found` page before the
  app boots, so React never hydrates mismatched HTML. Keep `PRERENDERED_PATHS`
  in step with `src/routes` (a test fails if they differ).
- Security headers and long-lived caching for `/assets` are not configured yet:
  they belong in `infra/` and are out of scope for the web app.

## Accessibility

Each page has one visible `h1`, a skip link and landmarks. The 3D canvas has a
text description that follows the live state, and the map's list is a full
alternative to the markers. Controls have 44px targets on touch screens.
Background events (scenario deliveries, expired holds) are announced politely;
actions report inline. Reduced motion is respected by the camera and the map.
