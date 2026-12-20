import { INVENTORY_ITEM_FOR_SUPPLY, isValidLatLng, type UrgencyLevel } from "@blanketrun/domain";

import type { Coordinates3D, DonationCentre, InventoryItem, ItemType, Shelter } from "@/types/domain";

/**
 * Turns records from the Blanket Run API into village entities.
 *
 * Shapes follow apps/api: GET /v1/centres (inventory/intake.ts listCentres)
 * and GET /v1/shelters (store/types.ts ShelterProfile). Both are readable by
 * any signed-in, active role. Nothing here invents a value the API does not
 * send: a shelter's capacity and district stay null until a manager records them.
 */

export interface ApiCentre {
  centreId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
  stock: { item: string; available: number; held: number; collected: number; delivered: number; version: number }[];
}

export interface ApiShelter {
  shelterId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  occupancy: number;
  capacity?: number | null;
  district?: string | null;
  active?: boolean;
  stock: { BLANKET: number; JACKET: number };
  inbound?: { BLANKET: number; JACKET: number };
  lastVerifiedAt: string | null;
  version: number;
  forecast?: {
    minTemperatureC: number | null;
    urgency: UrgencyLevel | null;
    periodKey?: string | null;
    status: "OK" | "NO_FORECAST" | "FORECAST_EXPIRED" | "INSUFFICIENT_DATA";
  };
}

/* ------------------------------------------------------------------------ */
/* Plots                                                                     */
/* ------------------------------------------------------------------------ */

export interface Plot {
  id: string;
  coordinates: Coordinates3D;
  rotationY: number;
}

/**
 * Building plots on the flat valley floor, each 3.6 units off a road
 * centreline and facing it. The first five are the plots the village was
 * composed around (two depots, three shelters); the rest sit along the two
 * main avenues inside the valley, clear of the roundabout, pond and spurs.
 */
const CENTRE_PLOTS: Plot[] = [
  { id: "c1", coordinates: [-8.2, 0, -13.1], rotationY: 0 },
  { id: "c2", coordinates: [-8.8, 0, 3.6], rotationY: Math.PI },
];
const SHELTER_PLOTS: Plot[] = [
  { id: "s1", coordinates: [13.1, 0, -7.8], rotationY: -Math.PI / 2 },
  { id: "s2", coordinates: [8.2, 0, 13.1], rotationY: Math.PI },
  { id: "s3", coordinates: [-3.6, 0, 7.2], rotationY: Math.PI / 2 },
];
const SHARED_PLOTS: Plot[] = [
  { id: "a1", coordinates: [15.6, 0, 3.6], rotationY: Math.PI },
  { id: "a2", coordinates: [-15.6, 0, -3.6], rotationY: 0 },
  { id: "a3", coordinates: [3.6, 0, -15.6], rotationY: -Math.PI / 2 },
  { id: "a4", coordinates: [-3.6, 0, 15.6], rotationY: Math.PI / 2 },
  { id: "a5", coordinates: [-15.6, 0, 3.6], rotationY: Math.PI },
  { id: "a6", coordinates: [3.6, 0, 15.6], rotationY: -Math.PI / 2 },
  { id: "a7", coordinates: [-3.6, 0, -15.6], rotationY: Math.PI / 2 },
];

export const PLOT_COUNT = CENTRE_PLOTS.length + SHELTER_PLOTS.length + SHARED_PLOTS.length;

/** FNV-1a: a stable 32-bit hash, so the same id always prefers the same plot. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export type PlotMemory = Record<string, string>;

/**
 * Gives every entity a plot. An entity keeps the plot it had before (from
 * `memory`, saved on this device) whenever that plot is still free, so adding
 * or removing other entities never moves it. New entities take a plot chosen
 * by a hash of their id: the same answer on every refresh and every device
 * with the same records. Centres prefer depot plots and shelters shelter
 * plots, then both share the avenue plots. Entities beyond the last plot get
 * no position and are listed, not drawn.
 */
export function assignPlots(
  entities: { id: string; kind: "centre" | "shelter" }[],
  memory: PlotMemory = {},
): { placed: Map<string, Plot>; unplaced: string[] } {
  const all = [...CENTRE_PLOTS, ...SHELTER_PLOTS, ...SHARED_PLOTS];
  const byId = new Map(all.map((p) => [p.id, p]));
  const taken = new Set<string>();
  const placed = new Map<string, Plot>();
  const sorted = [...entities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // 1. Entities keep remembered plots (first claim wins on a conflict).
  for (const e of sorted) {
    const plot = byId.get(memory[e.id] ?? "");
    if (plot && !taken.has(plot.id)) {
      taken.add(plot.id);
      placed.set(e.id, plot);
    }
  }

  // 2. Everyone else: own-kind plots first, then the shared avenue, by hash.
  const unplaced: string[] = [];
  for (const e of sorted) {
    if (placed.has(e.id)) continue;
    const pools = [e.kind === "centre" ? CENTRE_PLOTS : SHELTER_PLOTS, SHARED_PLOTS];
    let found: Plot | undefined;
    for (const pool of pools) {
      const start = hashId(e.id) % pool.length;
      for (let i = 0; i < pool.length && !found; i++) {
        const candidate = pool[(start + i) % pool.length];
        if (!taken.has(candidate.id)) found = candidate;
      }
      if (found) break;
    }
    if (found) {
      taken.add(found.id);
      placed.set(e.id, found);
    } else unplaced.push(e.id);
  }
  return { placed, unplaced };
}

/* ------------------------------------------------------------------------ */
/* Mapping                                                                   */
/* ------------------------------------------------------------------------ */

const ITEM_LABEL: Record<string, string> = {
  THERMAL_BLANKET: "Thermal Blankets",
  WINTER_COAT: "Insulated Coats",
  SLEEPING_BAG: "Sub-Zero Sleeping Bags",
};

function geoOf(lat: number | null, lng: number | null) {
  const geo = { lat: lat ?? NaN, lng: lng ?? NaN };
  return isValidLatLng(geo) ? geo : null;
}

export function toCentre(api: ApiCentre, plot: Plot): DonationCentre {
  const inventory: InventoryItem[] = [];
  for (const line of api.stock) {
    // The API keys stock by item type (CENTRE#…/ITEM#THERMAL_BLANKET). Supply
    // names (BLANKET, JACKET) belong to demand decisions; accept them too.
    const itemType = (
      line.item in ITEM_LABEL
        ? line.item
        : INVENTORY_ITEM_FOR_SUPPLY[line.item as keyof typeof INVENTORY_ITEM_FOR_SUPPLY]
    ) as ItemType | undefined;
    if (!itemType) continue;
    inventory.push({
      itemType,
      label: ITEM_LABEL[itemType] ?? itemType,
      availableQty: line.available,
      reservedQty: line.held,
      collectedQty: line.collected,
      deliveredQty: line.delivered,
      version: line.version,
    });
  }
  return {
    id: api.centreId,
    name: api.name,
    district: "",
    coordinates: plot.coordinates,
    rotationY: plot.rotationY,
    geo: geoOf(api.latitude, api.longitude),
    inventory,
    status: inventory.some((i) => i.availableQty > 0) ? "ONLINE" : "LOW_STOCK",
  };
}

export function toShelter(api: ApiShelter, plot: Plot): Shelter {
  const f = api.forecast;
  const verified = api.lastVerifiedAt ? Date.parse(api.lastVerifiedAt) : NaN;
  return {
    id: api.shelterId,
    name: api.name,
    district: api.district ?? "",
    coordinates: plot.coordinates,
    rotationY: plot.rotationY,
    geo: geoOf(api.latitude, api.longitude),
    occupancy: api.occupancy,
    capacity: typeof api.capacity === "number" ? api.capacity : null,
    version: api.version,
    stock: { BLANKET: api.stock.BLANKET, JACKET: api.stock.JACKET },
    ...(Number.isFinite(verified) ? { stockVerifiedAt: verified } : {}),
    demands: [],
    ...(f && f.status === "OK" && f.urgency && f.minTemperatureC !== null
      ? {
          demandSignal: {
            urgency: f.urgency,
            nightMinC: f.minTemperatureC,
            bandLabel: `${f.urgency.toLowerCase()} urgency`,
          },
        }
      : {}),
  };
}

export interface LiveSnapshot {
  centres: DonationCentre[];
  shelters: Shelter[];
  /** Names of records that exist but have no plot left in the village view. */
  unplaced: string[];
  memory: PlotMemory;
}

/** Builds the village's entities from one API read. Inactive centres are left out. */
export function buildSnapshot(centres: ApiCentre[], shelters: ApiShelter[], memory: PlotMemory = {}): LiveSnapshot {
  const activeCentres = dedupe(
    centres.filter((c) => c.active),
    (c) => c.centreId,
  );
  const uniqueShelters = dedupe(shelters, (s) => s.shelterId);
  const { placed, unplaced } = assignPlots(
    [
      ...activeCentres.map((c) => ({ id: c.centreId, kind: "centre" as const })),
      ...uniqueShelters.map((s) => ({ id: s.shelterId, kind: "shelter" as const })),
    ],
    memory,
  );
  const nextMemory: PlotMemory = { ...memory };
  for (const [id, plot] of placed) nextMemory[id] = plot.id;
  const names = new Map([
    ...activeCentres.map((c) => [c.centreId, c.name] as const),
    ...uniqueShelters.map((s) => [s.shelterId, s.name] as const),
  ]);
  return {
    centres: activeCentres.flatMap((c) => {
      const plot = placed.get(c.centreId);
      return plot ? [toCentre(c, plot)] : [];
    }),
    shelters: uniqueShelters.flatMap((s) => {
      const plot = placed.get(s.shelterId);
      return plot ? [toShelter(s, plot)] : [];
    }),
    unplaced: unplaced.map((id) => names.get(id) ?? id),
    memory: nextMemory,
  };
}

/** One record per id: a repeated id in a response never draws a second building. */
function dedupe<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const item of items) seen.set(key(item), item);
  return [...seen.values()];
}

/**
 * Keeps the previous object for any entity whose content is unchanged, so a
 * refresh only re-renders what actually changed and never rebuilds the scene.
 */
export function reconcile<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const before = new Map(previous.map((e) => [e.id, e]));
  let changed = previous.length !== next.length;
  const out = next.map((e, i) => {
    const old = before.get(e.id);
    if (old && JSON.stringify(old) === JSON.stringify(e)) {
      if (previous[i] !== old) changed = true;
      return old;
    }
    changed = true;
    return e;
  });
  return changed ? out : previous;
}
