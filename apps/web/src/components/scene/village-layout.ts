/**
 * Static spatial layout of the village shared by terrain, roads and the forest
 * scatter. Building positions themselves come from the (sample) data layer.
 */

export interface RoadSegment {
  from: [number, number];
  to: [number, number];
  width: number;
}

export const ROADS: RoadSegment[] = [
  // Main avenues continue out of the valley through gaps in the hills.
  { from: [-42, 0], to: [42, 0], width: 2.0 },
  { from: [0, -42], to: [0, 42], width: 2.0 },
  // Spurs to depots and shelters.
  { from: [-10.6, -9.5], to: [0, -9.5], width: 2.0 },
  { from: [9.5, -10.6], to: [9.5, 0], width: 2.0 },
  { from: [0, 9.5], to: [10.6, 9.5], width: 2.0 },
];

/** Central roundabout: island radius, driving lane radius, outer kerb radius. */
export const ROUNDABOUT = { island: 2.1, lane: 2.85, outer: 3.95 };
export const PLAZA_RADIUS = ROUNDABOUT.outer + 0.4;

export const POND = { x: -14.2, z: 12.4, rx: 3.3, rz: 2.2 };

export const LAMP_POSITIONS: [number, number][] = [
  [-3.3, -3.3],
  [3.3, 3.3],
  [-6.4, 1.6],
  [6.4, -1.6],
  [-1.6, 6.2],
  [1.6, -6.2],
  [8.2, -4.4],
  [-4.6, -8.2],
  [4.6, 8.2],
  [11.5, 1.6],
  [-1.6, -12.4],
];

export function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Height of the snow terrain. The valley floor (and road corridors) stay flat. */
export function terrainHeight(x: number, z: number) {
  const d = Math.hypot(x, z);
  const valley = smoothstep(18, 36, d);
  if (valley <= 0) return 0;
  // Keep the two main avenues on a level cut through the hills.
  const corridor = smoothstep(2.6, 7.5, Math.min(Math.abs(x), Math.abs(z)));
  const ridge =
    Math.sin(x * 0.12 + 0.6) * Math.cos(z * 0.11 - 0.3) * 1.8 +
    Math.sin((x + z) * 0.08) * 1.2 +
    Math.sin(x * 0.31 - z * 0.27) * 0.35 +
    2.6;
  return Math.max(0, ridge * (1 + d * 0.025) * valley * corridor);
}

export function distanceToSegment(px: number, pz: number, seg: RoadSegment) {
  const [ax, az] = seg.from;
  const [bx, bz] = seg.to;
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Unit vector (x, z) from a point towards the closest point on any road centreline. */
export function directionToNearestRoad(x: number, z: number): [number, number] {
  let best = Infinity;
  let dir: [number, number] = [0, 1];
  for (const seg of ROADS) {
    const [ax, az] = seg.from;
    const [bx, bz] = seg.to;
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq));
    const cx = ax + t * dx - x;
    const cz = az + t * dz - z;
    const d = Math.hypot(cx, cz);
    if (d < best && d > 1e-6) {
      best = d;
      dir = [cx / d, cz / d];
    }
  }
  return dir;
}

/** Distance from a point to the nearest road edge (negative inside a road). */
export function distanceToRoadEdge(x: number, z: number) {
  let best = Infinity;
  for (const seg of ROADS) {
    best = Math.min(best, distanceToSegment(x, z, seg) - seg.width / 2);
  }
  return best;
}

/** Deterministic PRNG so the scatter is identical on every load. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Replaces any route waypoint at the roundabout centre with an arc around the
 * island, so vehicles circulate instead of driving through the monument.
 * Arcs run counter-clockwise seen from above (right-hand traffic).
 */
export function routeAroundRoundabout(waypoints: [number, number, number][], steps = 10): [number, number, number][] {
  const out: [number, number, number][] = [];
  const r = ROUNDABOUT.lane;
  waypoints.forEach((wp, i) => {
    const atCentre = Math.hypot(wp[0], wp[2]) < 0.5;
    const prev = waypoints[i - 1];
    const next = waypoints[i + 1];
    if (!atCentre || !prev || !next) {
      out.push(wp);
      return;
    }
    const a0 = Math.atan2(prev[2], prev[0]);
    const a1 = Math.atan2(next[2], next[0]);
    // Counter-clockwise from above means decreasing atan2(z, x) here.
    let sweep = a1 - a0;
    while (sweep >= 0) sweep -= Math.PI * 2;
    for (let s = 0; s <= steps; s++) {
      const a = a0 + (sweep * s) / steps;
      out.push([Math.cos(a) * r, wp[1], Math.sin(a) * r]);
    }
  });
  return out;
}
