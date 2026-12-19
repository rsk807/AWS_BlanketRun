import { haversineKm, isValidLatLng, type LatLng } from "@blanketrun/domain";

/**
 * Road routing behind a provider interface.
 *
 * The OSRM provider uses the public demo server, which is meant for light,
 * non-production use: requests are made only when a person opens a route,
 * one at a time with at least a second between them, and answers are cached
 * for the session. When it fails, the UI falls back to a clearly labelled
 * straight-line estimate instead of inventing a road path.
 */

export interface RouteResult {
  kind: "road" | "straight-line";
  provider: string;
  /** [lat, lng] pairs. */
  path: [number, number][];
  distanceKm: number;
  /** Road routes only. */
  durationMin: number | null;
  note?: string;
}

export interface RoutingProvider {
  name: string;
  route(from: LatLng, to: LatLng, signal?: AbortSignal): Promise<RouteResult>;
}

export class RoutingError extends Error {
  override name = "RoutingError";
}

const OSRM_DEMO = "https://router.project-osrm.org/route/v1/driving";

export function osrmProvider(baseUrl = OSRM_DEMO): RoutingProvider {
  let lastRequest = 0;
  return {
    name: "OSRM demo server",
    async route(from, to, signal) {
      const wait = Math.max(0, lastRequest + 1100 - Date.now());
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastRequest = Date.now();
      const url = `${baseUrl}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`;
      const timeout = AbortSignal.timeout(8000);
      const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (res.status === 429) throw new RoutingError("The routing service is rate limiting requests.");
      if (!res.ok) throw new RoutingError(`The routing service responded ${res.status}.`);
      const body = (await res.json()) as {
        code?: string;
        routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
      };
      const best = body.routes?.[0];
      if (body.code !== "Ok" || !best) throw new RoutingError("No road route was found between these points.");
      return {
        kind: "road",
        provider: "OSRM (OpenStreetMap data)",
        path: best.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]),
        distanceKm: Math.round((best.distance / 1000) * 10) / 10,
        durationMin: Math.round(best.duration / 60),
      };
    },
  };
}

export function straightLine(from: LatLng, to: LatLng, note: string): RouteResult {
  return {
    kind: "straight-line",
    provider: "Straight-line estimate",
    path: [
      [from.lat, from.lng],
      [to.lat, to.lng],
    ],
    distanceKm: Math.round(haversineKm(from, to) * 10) / 10,
    durationMin: null,
    note,
  };
}

const cache = new Map<string, Promise<RouteResult>>();
const STORAGE_KEY = "br-route-cache-v1";

function readStored(): Record<string, RouteResult> {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, RouteResult>;
  } catch {
    return {};
  }
}

function store(key: string, value: RouteResult) {
  try {
    const all = readStored();
    all[key] = value;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage may be unavailable; the in-memory cache still works.
  }
}

const provider = osrmProvider();

/** Road route if available, otherwise a labelled straight-line estimate. Never throws. */
export function getRoute(from: LatLng | null, to: LatLng | null): Promise<RouteResult | null> {
  if (!isValidLatLng(from) || !isValidLatLng(to)) return Promise.resolve(null);
  const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const stored = readStored()[key];
  if (stored) {
    const p = Promise.resolve(stored);
    cache.set(key, p);
    return p;
  }
  const pending = provider
    .route(from, to)
    .then((r) => {
      store(key, r);
      return r;
    })
    .catch((err: unknown) => {
      // Let a later attempt try the road route again.
      cache.delete(key);
      const reason = err instanceof Error ? err.message : "The routing service is unavailable.";
      return straightLine(from, to, `${reason} Showing a straight line, not a road path.`);
    });
  cache.set(key, pending);
  return pending;
}
