# Web app (`apps/web`)

TanStack Start (React 19, Vite) prerendered to static HTML and hosted on
Amplify. Signed in, every page reads live data from the API. Signed out (and
in a build without sign-in) the app shows the **interactive demonstration**:
an illustrative dataset that runs entirely in the browser and never calls the
API. Every page labels it, and nothing in it is presented as live data. The
demonstration appears only once the visitor is confirmed signed out; if the
session check can't reach the server, the page shows a connection error
instead.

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
| `/login` | Sign in and accounts | Sign in, create an account, volunteer request, invitation, recovery, MFA. Opened from **Sign in** in the top bar and the village toolbar, and the mobile menu's **Account** section; not in the sitemap, `noindex`. See [Sign-in and accounts](#sign-in-and-accounts) |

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
| Vans in service | Vans with status `AVAILABLE` (out-of-service vans are left out); the sub-line sums their free cargo slots |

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

`frameloop="demand"` was not adopted: camera damping, glides and idle figures
need continuous frames, and rendering already stops while the tab is hidden.

## Village time of day and snow

There are no environment controls. **Light follows the visitor's local clock**
(`src/lib/local-clock.ts`, the same clock as the clock tower and the HUD) through
night, dawn, sunrise, morning, daytime, afternoon, sunset and dusk
(`src/components/scene/lighting-presets.ts`). Neighbouring stages blend with a
smoothstep, so dawn and dusk take about an hour and a minute never visibly
jumps (a test checks this across all 1,440 minutes). Each clock tick reads the
device time afresh, so nothing drifts in a long-open tab, and returning to a
hidden tab ticks at once. Before the first client tick (the prerendered page)
the village shows dusk.

**Snow is always heavy** (`Snowfall.tsx`): four depths of flake, each flake
with its own speed, sway and wind response under two slow, unrelated gusts, and
re-entering at a random spot so no column repeats. It is visual atmosphere,
**not weather**: the village does not claim it is snowing where the visitor is,
and the forecast drives only demand. Graphics quality scales the flake count
(table above) and reduced motion holds the flakes still.

The bottom bar shows the local time and the stage. On sample data it also has
**Pause** for the delivery simulation (moving content needs a way to stop it);
**Restart** is in development builds only.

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

## Sign-in and accounts

Sign-in switches on only when the build sets `VITE_AUTH_MODE=cognito` and
`VITE_API_BASE_URL` (`src/lib/auth-mode.ts`; see
[infra-backend.md](infra-backend.md), "Deployment order"). Until then the
screens validate in the browser and send nothing, and the panel says
"Accounts open when Blanket Run goes live".

**Screens** (`src/routes/login.tsx`): sign in, create an account, volunteer
request, invitation and first password, forgotten password and reset code,
MFA code and first-time TOTP setup, pending approval, account not active,
session expired and access denied. `?screen=create|request` and
`?reason=expired|denied` open those directly; `?next=/village` (or any page
inside the app) is where a successful sign-in returns, checked by `safeNext`.

**There is no self sign-up and no role picker.** The pool is invitation-only.
**Create an account** offers the two real ways in: a volunteer sends a request
(name, email, optional note: `POST /auth/access-request`, which records a
pending request and always answers the same way), or someone with an
invitation sets their password. Managers are told a coordinator sets up their
account and site. Roles, shelters and centres are assigned by an admin and
enforced by the API on every request; nothing the browser sends can raise them.
An account the API reports as `PENDING` or `SUSPENDED` gets its own screen
instead of a form error. There is no email-verification screen: Cognito marks
invited addresses verified, and the invitation itself proves the address.

**Development controls.** In `bun run dev` only, a bar steps through every
screen and the loading and error states
(`src/components/auth/LoginPreviewControls.tsx`, loaded behind
`import.meta.env.DEV`, so production bundles do not contain it).

**Session.** The access token stays in memory and the refresh token behind the
API's HttpOnly cookie (`src/lib/api-session.ts`); nothing is put in
`localStorage`. On load the app renews the session once. Signed in, the top bar
and the village toolbar show the account (initials, role) with **Sign out**, and
the navigation lists the pages for that role (`pageAllowed` in
`src/lib/auth-session.ts`). That only tidies the interface; the API checks
every request.

## Live entities in the village

Signed in and active, the app reads centres and shelters from the API every
minute while visible (`src/services/live-sync.ts`) and replaces the sample
dataset entirely: no sample people, vans, deliveries or simulation run beside
real records, and the in-browser workflow actions are refused with "This
change isn't connected to the Blanket Run API yet". The data label reads
**Live data · updated 14:05**, or **stale** after a failed read (what is shown
stays).

Placement (`src/lib/live-entities.ts`): 12 building plots on the flat valley
floor, each facing a road; the first five are the plots the village was
composed around. A new record takes a plot chosen by a hash of its id, so the
same records always land in the same places; the assignment is then
remembered on the device (`localStorage` `br-plots`, ids only), so adding or
removing others never moves it. Records beyond the last plot are listed in the
directory, not drawn. Repeated ids are drawn once, inactive centres not at all.
Unchanged records keep their objects on refresh, so only what changed
re-renders and the scene is never rebuilt.

Not shown, because the API doesn't provide it yet: volunteers and vans,
shelter capacity and district. See [backend.md](backend.md), "Village
entities".

## Data in the demonstration: what is illustrative, simulated or real

| Source | Kind | Notes |
|---|---|---|
| Centres, shelters, stock, volunteers, vans | Sample | `src/data/initial-village.ts`. Locations are sample points in Delhi. Signed in with the API configured, centres and shelters come from the API instead (see above) |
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
