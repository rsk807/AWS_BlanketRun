/**
 * Guided tours. Each step points at an element by its `data-tour` attribute,
 * so tours follow the real controls rather than screen positions. A step whose
 * target is missing (hidden on this screen size, say) is shown centred.
 *
 * Completion is stored per tour and version: bump a tour's version when its
 * steps change meaningfully and people will be offered it again.
 */
export interface TourStep {
  /** `data-tour` value of the element to highlight, or null for a centred step. */
  target: string | null;
  title: string;
  body: string;
}

export interface Tour {
  id: TourId;
  version: number;
  title: string;
  /** Page the tour runs on; starting it elsewhere navigates there first. */
  path: string;
  steps: TourStep[];
}

export type TourId =
  | "welcome"
  | "dashboard"
  | "map"
  | "village"
  | "inventory"
  | "shelters"
  | "volunteers"
  | "concurrency"
  | "activity"
  | "admin"
  | "login";

export const TOURS: Record<TourId, Tour> = {
  welcome: {
    id: "welcome",
    version: 2,
    title: "Welcome to Blanket Run",
    path: "/",
    steps: [
      {
        target: null,
        title: "Welcome to Blanket Run",
        body: "Blanket Run coordinates winter donations: collection centres check and store blankets and jackets, shelters say what they need tonight, and volunteers deliver. This short tour shows where everything lives.",
      },
      {
        target: "nav",
        title: "Every workspace, one click away",
        body: "Dashboard, the live map, inventory, shelters, volunteers, the concurrency lab and the activity log. The sidebar stays put while pages scroll.",
      },
      {
        target: "sidebar-toggle",
        title: "Make room",
        body: "On a desktop, the chevron on the sidebar's edge shrinks it to an icon rail and back. Pages with side panels have the same chevron, so a map, table or the village can take the full width.",
      },
      {
        target: "open-3d",
        title: "Two ways to see the operation",
        body: "Open the full-screen 3D village to see the same centres, shelters and vans as a winter scene. In the village, “Back to Dashboard” brings you here. We remember which one you used last.",
      },
      {
        target: "data-source",
        title: "This is sample data",
        body: "Everything you see is a labelled sample dataset running in your browser. No backend is connected yet, and vans show planned routes, never GPS positions.",
      },
      {
        target: "help",
        title: "Help is always here",
        body: "Replay this tour, or take a short tour of whichever page you are on. Each tour takes under a minute and you can skip at any time.",
      },
    ],
  },
  dashboard: {
    id: "dashboard",
    version: 1,
    title: "Dashboard",
    path: "/",
    steps: [
      {
        target: "status",
        title: "Tonight at a glance",
        body: "Operational status, when the numbers were last updated, and tonight's forecast low. The forecast is labelled as a sample until a real one is connected.",
      },
      {
        target: "quick-actions",
        title: "Quick actions",
        body: "Jump straight to the common jobs: register a shelter, log a donation, check intake, review demand or dispatch a volunteer.",
      },
      {
        target: "kpis",
        title: "Key numbers",
        body: "Stock available at collection centres, demand shelters have approved, what is still short after reservations, and what is moving now.",
      },
      {
        target: "chart-demand",
        title: "Demand against supply",
        body: "For each shelter, tonight's requirement and how much of it is already covered by stock on hand and deliveries on the way. Hover a bar or switch to the table for exact numbers.",
      },
      {
        target: "chart-forecast",
        title: "Cold drives demand",
        body: "The forecast low for each night and the blankets and jackets that temperature calls for. Below 8 °C every person needs two blankets and a jacket.",
      },
      {
        target: "priorities",
        title: "What needs attention",
        body: "Critical shelters, low stock and approvals waiting, sorted by urgency, each linked to the page where you act on it.",
      },
    ],
  },
  map: {
    id: "map",
    version: 2,
    title: "Live map",
    path: "/map",
    steps: [
      {
        target: "map-canvas",
        title: "The real geography",
        body: "Collection centres are squares, shelters are circles coloured by urgency and sized by how many people they house. Nearby places group into a numbered cluster when you zoom out.",
      },
      {
        target: "map-layers",
        title: "Layers and filters",
        body: "Show or hide centres, shelters, delivery routes and shortage rings, or filter shelters by urgency.",
      },
      {
        target: "map-legend",
        title: "Reading the map",
        body: "The legend explains every symbol. Routes are planned paths between a centre and a shelter, not live vehicle tracking.",
      },
      {
        target: "map-list",
        title: "Search and list",
        body: "Every place is also listed here, which works with a keyboard and screen readers. Selecting one centres it on the map.",
      },
      {
        target: "map-details",
        title: "Details and the 3D link",
        body: "The selected place's stock and needs. “Show in 3D” opens the same place in the village, and the village can bring you back here.",
      },
      {
        target: "map-panel-toggle",
        title: "Give the map more room",
        body: "Collapse the details or the list with the chevron on the panel's edge. The map keeps its zoom and selection, and the named tab on the edge brings the panel back.",
      },
    ],
  },
  village: {
    id: "village",
    version: 3,
    title: "3D village",
    path: "/village",
    steps: [
      {
        target: "village-scene",
        title: "Move around the village",
        body: "Drag to orbit. Right-drag, or drag with two fingers, to pan. Scroll or pinch to zoom. On a keyboard, use the toolbar buttons.",
      },
      {
        target: "village-presets",
        title: "Camera views, zoom and reset",
        body: "Jump to an overview, the collection centres, the shelters or the deliveries in progress; the camera glides there. Beside them, zoom step by step or reset to the whole village.",
      },
      {
        target: "village-search",
        title: "Find and inspect a place",
        body: "Search for a centre, shelter, van or volunteer, or click a building in the scene. The arrows step through every location in turn.",
      },
      {
        target: "village-inspector",
        title: "The inspector",
        body: "Details of whatever is selected: stock, open needs, inbound vans and the route. From here you can jump to the same place on the geographic map.",
      },
      {
        target: "village-panel-toggle",
        title: "Full-width village",
        body: "Collapse the inspector with the chevron on its edge and the village fills the screen. The camera and your selection stay put; the Inspector tab brings it back.",
      },
      {
        target: "village-layers",
        title: "Layers",
        body: "Hide centres, shelters, people, vans or the selected route to declutter the scene.",
      },
      {
        target: "village-scene-controls",
        title: "Time and light",
        body: "The village follows your local time, from morning light to night, with snow always falling. The clock shows your time, and the delivery simulation can be paused.",
      },
      {
        target: "village-quality",
        title: "Graphics quality",
        body: "Auto picks a level for your device. Choose Low on older phones or laptops: it keeps every building, label and route but turns off shadows and most snow.",
      },
      {
        target: "back-to-dashboard",
        title: "Back to the dashboard",
        body: "Return to the operations dashboard at any time. Next time you open Blanket Run we start where you left off.",
      },
    ],
  },
  inventory: {
    id: "inventory",
    version: 1,
    title: "Inventory and intake",
    path: "/inventory",
    steps: [
      {
        target: "inventory-stock",
        title: "Stock by stage",
        body: "Each collection centre's stock: available to claim, held for a volunteer, collected and on a van, and delivered.",
      },
      {
        target: "inventory-intake",
        title: "Intake checks",
        body: "Donations wait here until someone checks them. Record how many passed, the size, and why any were rejected. Only checked items become available.",
      },
    ],
  },
  shelters: {
    id: "shelters",
    version: 2,
    title: "Shelters and demand",
    path: "/shelters",
    steps: [
      {
        target: "shelters-forecast",
        title: "Forecast-based suggestions",
        body: "The demand engine turns tonight's forecast low into a requirement per shelter: occupancy times the blankets and jackets that temperature calls for.",
      },
      {
        target: "shelters-list",
        title: "Accept, edit or reject",
        body: "Each shelter reviews the suggestion. Accept it, change the amount, or reject it. Shelters can also update their headcount and stock on hand.",
      },
      {
        target: "shelters-panel",
        title: "Focus on the shelters",
        body: "On wide screens, collapse the supply summary with the chevron beside it so the shelter list takes the full width. Its tab brings it back.",
      },
    ],
  },
  volunteers: {
    id: "volunteers",
    version: 1,
    title: "Volunteers and dispatch",
    path: "/volunteer",
    steps: [
      {
        target: "volunteer-claim",
        title: "Reserve stock for a run",
        body: "A volunteer claims stock for a shelter. If two people claim the last units at once, only one claim succeeds, and a repeated request is recognised rather than counted twice.",
      },
      {
        target: "volunteer-runs",
        title: "Holds, pickup and handover",
        body: "A claim is held for 15 minutes. Mark it collected at the centre, then confirm the handover with the shelter's PIN.",
      },
      {
        target: "volunteer-notices",
        title: "Route changes",
        body: "If a shelter lowers its demand while a van is on the way, the change appears here for the volunteer to acknowledge. Nothing is rerouted silently.",
      },
    ],
  },
  concurrency: {
    id: "concurrency",
    version: 1,
    title: "Concurrency lab",
    path: "/concurrency",
    steps: [
      {
        target: "concurrency-scenarios",
        title: "Why stock is never oversold",
        body: "Step through two volunteers claiming the same stock at the same moment, and see why exactly one claim wins. This is a visual model of the planned server behaviour.",
      },
    ],
  },
  activity: {
    id: "activity",
    version: 1,
    title: "Activity",
    path: "/activity",
    steps: [
      {
        target: "activity-filters",
        title: "Everything that happened",
        body: "Deliveries, claims, approvals and intake checks from this session. Filter by type to find a particular event.",
      },
    ],
  },
  admin: {
    id: "admin",
    version: 1,
    title: "Administration",
    path: "/admin",
    steps: [
      {
        target: "admin-overview",
        title: "Accounts and places",
        body: "Approve volunteer requests, invite managers, suspend accounts, and register centres, shelters and vans. Every change is saved through Blanket Run and shows its result.",
      },
    ],
  },
  login: {
    id: "login",
    version: 2,
    title: "Signing in",
    path: "/login",
    steps: [
      {
        target: "login-panel",
        title: "Accounts by invitation",
        body: "Coordinators, managers and approved volunteers sign in here. New volunteers can ask to join with Create an account; a coordinator approves each request and sends an invitation.",
      },
    ],
  },
};

/** The tour for a page, if it has one. */
export function tourForPath(pathname: string): TourId | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const match = (Object.values(TOURS) as Tour[]).find((t) => t.id !== "welcome" && t.path === path);
  return match?.id ?? null;
}

export type TourOutcome = "done" | "skipped";

export function tourStorageKey(id: TourId) {
  return `br-tour:${id}:v${TOURS[id].version}`;
}

export function readTourOutcome(id: TourId): TourOutcome | null {
  try {
    const v = localStorage.getItem(tourStorageKey(id));
    return v === "done" || v === "skipped" ? v : null;
  } catch {
    return null;
  }
}

export function writeTourOutcome(id: TourId, outcome: TourOutcome) {
  try {
    localStorage.setItem(tourStorageKey(id), outcome);
  } catch {
    // Storage blocked: the tour may be offered again.
  }
}

export function resetTours() {
  try {
    for (const id of Object.keys(TOURS) as TourId[]) localStorage.removeItem(tourStorageKey(id));
    localStorage.removeItem(TOUR_OFFER_KEY);
  } catch {
    // Nothing stored.
  }
}

export const TOUR_OFFER_KEY = "br-tour-offer";
