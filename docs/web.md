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
| `/` | Dashboard | The one thing to act on, quick actions, twelve key numbers, charts (demand against supply, forecast, stock, deliveries, districts, movement), priorities, activity |
| `/map` | Live map | Centres and shelters on OpenStreetMap: layers, urgency filters, clustering, legend, planned routes, list view as the accessible alternative |
| `/village` | 3D village | Full screen, outside the dashboard layout. The same places as a navigable winter village, with search, camera views, zoom, layers and graphics quality |
| `/inventory` | Inventory | Stock by centre and lifecycle stage; intake quality checks before stock becomes available |
| `/shelters` | Shelters & demand | Tonight's requirement per shelter, accept / edit / reject, counts, history, mid-route changes |
| `/volunteer` | Volunteers & dispatch | Reserve stock, collect, hand over with the shelter PIN, notices, printable manifest |
| `/concurrency` | Concurrency lab | Step-by-step model of two volunteers claiming the same stock |
| `/activity` | Activity | Session log with filters |
| `/login` | Sign-in preview | Design preview only. Sign-in is **off**: nothing is sent and nothing redirects here. The top bar's **Sign in** link and the mobile menu's **Account** section open it; it is not in the sitemap and it is `noindex`. See [Sign-in preview](#sign-in-preview) |

The map and the 3D village share one selection. Pick a shelter in either and
use **Show in 3D village** or **Geographic map**: the other view opens on the
same place.

## Dashboard and 3D village

The dashboard pages share a fixed sidebar (its own scroll) and a top bar with
the data-source label, help, the theme switch and **Open 3D Village**. On
phones the sidebar becomes a drawer. The 3D village is full screen with
**Back to Dashboard**, which returns to the last dashboard page.

The last view is remembered (`localStorage` `br-view`, `{"v":1,"view":"dashboard"|"village"}`).
If it was the village, opening `/` goes straight to `/village`; an inline
script does this before the dashboard paints (`src/lib/view-preference.ts`).

### Key numbers

Twelve tiles, each counted once from a single source:

| Tile | Source |
|---|---|
| Blankets / jackets available | Checked stock at all centres (held, collected and delivered stock excluded) |
| Approved demand, additional shortage, reserved stock, active deliveries, pending intake checks, critical shelters | Unchanged from before |
| Active collection centres | Centres in the dataset; the sub-line counts those low on stock |
| Active shelters | Shelters in the dataset; the sub-line sums tonight's occupancy |
| Completed deliveries | Delivered village runs plus delivered dispatch reservations. They are separate records, so the sum never counts a delivery twice |
| Pending volunteer approvals | Shown as "—", "Available once accounts are connected". There are no accounts in this build, so no number is invented |

## Collapsible panels

Side panels collapse so the main content (the village, the map, a table) can
take the full width. One component does this everywhere:
`WorkspacePanel` in `src/components/layout/WorkspacePanel.tsx`, with state in
`src/lib/panel-state.ts`.

| Panel id | Where | Side | Collapses from | Below that |
|---|---|---|---|---|
| `app-sidebar` | Dashboard layout | Left | `lg` (1024px), to a 68px icon rail | Phone drawer (unchanged) |
| `village-inspector` | 3D village inspector | Right | `md` (768px) | Bottom sheet (unchanged) |
| `map-list` | Map layers, filters and places | Left | `md` | Drawer, opened by **Layers and places** |
| `map-details` | Map details | Right | `md` | Stacked under the map |
| `inventory-intake` | Inventory intake checks | Right | `xl` (1280px) | Stacked |
| `shelters-supply` | Shelters supply summary and register | Right | `xl` | Stacked |
| `volunteer-coordination` | Volunteer notices and coordination | Right | `xl` | Stacked |

- **Toggle.** A chevron tab on the panel's edge. Its accessible name and
  tooltip say what it does ("Collapse inspector", "Show inspector"), and it
  has `aria-expanded` and `aria-controls`. Collapsed, a labelled tab stays on
  the edge as the way back. The sidebar rail keeps every link's name (as a
  tooltip and for screen readers).
- **Stays mounted.** Collapsing only animates the width (200ms, none with
  reduced motion) and marks the content `inert`. Nothing remounts: the R3F
  canvas keeps its WebGL context, camera and selection, and Leaflet keeps its
  map. The map watches its container with a `ResizeObserver` and calls
  `invalidateSize`; R3F resizes the canvas itself.
- **Remembered.** Desktop state is stored per panel in `localStorage`
  `br-panel:<id>` (`"open"` or `"closed"`). Phone drawers start closed and
  aren't stored.
- **Drawers.** On phones the map list is a slide-over: it focuses its close
  button, Esc or the scrim closes it, the page doesn't scroll behind it, and
  focus returns to the button that opened it. Picking a place closes it.
- **Never stuck hidden.** A link to a section inside a collapsed panel (such as
  **Process intake** → `/inventory#intake`) opens the panel, and so does a
  tour step whose target is inside one.
- The map legend starts collapsed when the map is narrower than 900px, so it
  doesn't hide markers.

## Themes and fonts

| Theme | When |
|---|---|
| Frosted Winter (light) | Default |
| Obsidian Winter (dark) | Chosen with the theme switch; stored in `localStorage` `br-theme` and applied before first paint |

All colours are tokens in `src/styles/app.css` (`:root` and `.dark`):
surfaces, lines, three ink levels, accent, status colours (ok, hold, short,
route, change) and four chart series colours, validated for colour-vision
deficiency on each theme's surface. Charts use the series colours only; status
colours keep their meaning.

Fonts are bundled from npm (`@fontsource`, all SIL Open Font License), with no
request to a font CDN:

| Font | Use |
|---|---|
| Geist (variable) | The interface |
| IBM Plex Mono 400/500 | Technical labels, eyebrows, times, codes |
| Archivo (variable, expanded width) | Only the oversized editorial heading on the sign-in preview (`.display`) |

## Guided tours

A welcome tour plus one tour per page and a nine-step 3D tutorial
(`src/lib/tours.ts`). They start from **Help** or the first-visit card, can be
skipped with Esc, move with the arrow keys, and highlight elements marked
`data-tour="..."`. Completion is stored per tour and version
(`br-tour:<id>:v<n>`); **Help → Reset tour progress** clears it. A test checks
that every route has a tour and that no tour runs past nine steps. The welcome,
map, village and shelters tours include a step on collapsing panels (bumped to
version 2, so people who finished them see the new step).

## 3D graphics quality

The **Graphics quality** menu in the village toolbar offers Auto, Low, Balanced and High
(`localStorage` `br-quality`, `src/lib/graphics-quality.ts`).

| Level | Pixel ratio cap | Shadows | Antialiasing | Outer forest | Snowfall |
|---|---|---|---|---|---|
| Low | 1 | off | off | about half the trees | 25% |
| Balanced | 1.25 | 1024 px map | on | about three quarters | 60% |
| High | 2 | 2048 px map | on | all | 100% |

Trees near the village centre are always drawn, so buildings, roads and
people look the same at every level. The thinning is deterministic.

**Forecast snow is data, not decoration.** In Forecast mode the village shows
snow only if the forecast snapshot reports snowfall for tonight (the largest
`snowfallCm` across shelters; under 2cm is light, more is heavy). It is never
inferred from temperature. The sample forecast has no snowfall, so Forecast
shows none, and the button's tooltip says so. Light and Heavy are labelled
decorative. `frameloop="demand"` was not adopted: camera damping, glides and
idle figures need continuous frames, and rendering already stops while the tab
is hidden.

Auto picks a level from the device (memory, cores, touch, reduced motion) and
steps down once if the frame rate stays low. It never steps back up, to avoid
flicker. Rendering stops while the tab is hidden. Without WebGL the village
shows a text alternative and a link back to the dashboard. Add `?perf` to the
URL to expose draw-call and triangle counts on `window.__villagePerf`.

## Map

Layers: collection centres, shelters, the selected delivery route, all planned
trips, and shortage rings. Shelters can be filtered by urgency. Markers
cluster when zoomed out (the selected place never does). A legend explains
shapes, colours and line styles. Planned trips are dotted straight lines
labelled "planned trip, not tracked": **there is no live vehicle tracking**.

Tiles: self-hosted [Protomaps](https://protomaps.com/) PMTiles were
considered for cost and control (one static file on S3 or Amplify, read with
HTTP range requests). Not adopted here: it needs a Leaflet vector plugin, a
style, and a hosted extract, which is a separate decision. No new tile or
routing service has been added; the app still uses OpenStreetMap standard
tiles and the public OSRM demo server.

## Sign-in preview

Sign-in is **off** (`AUTH_ENABLED = false` in `src/lib/auth-mode.ts`). `/login`
previews every screen of the intended Cognito flow, chosen with the preview
**Screen** select: sign in, request access, forgotten password, reset code,
invitation, set password, MFA code, MFA setup, pending approval, **Session
expired** and **Access denied**. `/login?reason=expired` and
`/login?reason=denied` open the last two directly (where an app would
redirect), and `/login?screen=request` opens the access request.

There is no self sign-up (the pool is invitation-only). **Request access** is
the volunteer's way in: name, email and an optional note, sent through
`requestAccess` to the public `POST /auth/access-request`, which records a
pending request for a coordinator to approve and always answers the same way.
The screen then shows pending approval.

The screens talk only to an `AuthAdapter` (`src/lib/auth-adapter.ts`), which
`authAdapter()` in `auth-mode.ts` returns. This build returns
`previewAuthAdapter`: every call resolves to "Preview only: sign-in is not
connected yet, so nothing was sent." and makes no network request (a test
checks this). Results map to screens: a `NEW_PASSWORD_REQUIRED` challenge to
set password, `SOFTWARE_TOKEN_MFA` to the MFA code, `MFA_SETUP` to TOTP setup
showing the `secretCode`, `code-sent` to the reset screen, `error` to an alert,
and a signed-in user awaiting approval to the pending screen. The Cognito
adapter comes with the backend; tokens will never be stored in `localStorage`
(see [`docs/security/auth-design.md`](security/auth-design.md)).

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
