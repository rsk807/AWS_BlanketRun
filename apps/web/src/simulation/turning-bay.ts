/**
 * Turning bays: a short paved lay-by across the road from each shelter, so a
 * van can turn round in one continuous forward sweep instead of pivoting on
 * the spot. Shared by the traffic simulation (the path) and the scene (the
 * paving), so the van always drives over real road surface.
 *
 * Pure geometry; no React or three.js.
 */
import { buildingAccessPoint, type Vec2 } from "./road-graph";

import type { Coordinates3D } from "@/types/domain";

export const TURN = {
  /** Turning radius of the van's centre during the sweep. */
  radius: 1.35,
  /** Lane centre offset from the road centreline (matches the traffic lanes). */
  lane: 0.55,
  /** Half width of the road the bays sit beside. */
  roadHalfWidth: 1.0,
  /** How far the paving reaches beyond the road edge. */
  bayDepth: 2.0,
  /** Half length of the bay along the road. */
  bayHalfLength: 2.35,
  /** Top speed through the sweep. */
  speed: 1.1,
  /**
   * Distance the van rolls forward in its lane before it starts to turn, so it
   * ends the turn clear of the junction it came from.
   */
  leadIn: 0.8,
} as const;

/** Angle of the closing (right-hand) arc that lines the van up in the opposite lane. */
const CLOSING = Math.acos(TURN.lane / TURN.radius);

export interface TurningBay {
  /** Road point in front of the shelter entrance. */
  access: Vec2;
  /** Unit vector pointing away from the shelter, across the road. */
  out: Vec2;
  /** Unit vector along the road, in the direction vans arrive. */
  along: Vec2;
  /** Centre of the paved bay. */
  center: Vec2;
}

/** Centre of the sweep along the road, measured from the access point in the arrival direction. */
const BAY_SHIFT = TURN.leadIn + 0.2;

export function shelterTurningBay(coords: Coordinates3D, rotationY = 0): TurningBay {
  const access = buildingAccessPoint(coords, rotationY);
  const dx = access[0] - coords[0];
  const dz = access[1] - coords[2];
  const len = Math.hypot(dx, dz) || 1;
  const out: Vec2 = [dx / len, dz / len];
  // Vans reach every shelter from the village centre outwards (the roads
  // radiate from the roundabout), so that is the arrival direction.
  let along: Vec2 = [-out[1], out[0]];
  if (along[0] * access[0] + along[1] * access[1] < 0) along = [-along[0], -along[1]];
  const reach = TURN.roadHalfWidth + TURN.bayDepth / 2;
  return {
    access,
    out,
    along,
    center: [access[0] + out[0] * reach + along[0] * BAY_SHIFT, access[1] + out[1] * reach + along[1] * BAY_SHIFT],
  };
}

/**
 * Path of the van's centre for a turn-round at a shelter kerb, as closely
 * spaced points. Starts at the van's stopped pose (kerb lane, heading `f`)
 * and ends in the opposite lane heading back, after:
 *   1. a left sweep across the road and through the bay (past 180°), then
 *   2. a right-hand arc that straightens up in the other lane.
 * Also returns the centreline point level with the end, where the normal
 * return route picks up.
 */
export function turnRoundPath(access: Vec2, heading: Vec2, kerbSide: Vec2, step = 0.08) {
  const R = TURN.radius;
  // Local frame: x across the road (+ = kerb side), y along the arrival heading.
  const toWorld = (x: number, y: number): Vec2 => [
    access[0] + kerbSide[0] * x + heading[0] * y,
    access[1] + kerbSide[1] * x + heading[1] * y,
  ];
  const points: Vec2[] = [];
  for (let y = 0; y < TURN.leadIn; y += step) points.push(toWorld(TURN.lane, y));
  const c1: Vec2 = [TURN.lane - R, TURN.leadIn];
  const sweep = Math.PI + CLOSING;
  for (let a = 0; a < sweep; a += step / R) points.push(toWorld(c1[0] + R * Math.cos(a), c1[1] + R * Math.sin(a)));
  const p1: Vec2 = [c1[0] + R * Math.cos(sweep), c1[1] + R * Math.sin(sweep)];
  const c2: Vec2 = [p1[0] - R * Math.cos(CLOSING), p1[1] - R * Math.sin(CLOSING)];
  for (let a = CLOSING; a > 0; a -= step / R) points.push(toWorld(c2[0] + R * Math.cos(a), c2[1] + R * Math.sin(a)));
  const endY = c2[1];
  points.push(toWorld(-TURN.lane, endY));
  // The start of this path is the access point; `rejoinDistance` is how far
  // back along the arrival road the turn ends.
  return { points, rejoin: toWorld(0, endY), rejoinDistance: -endY };
}

/** Radius of the bay's two outer (away-from-road) corners. */
export const BAY_CORNER_RADIUS = 0.9;

/**
 * Outline of the bay paving in its own frame: `a` along the road from the bay
 * centre, `o` outwards from the road centreline. It overlaps the road edge slightly so the two
 * surfaces meet without a seam.
 */
export function bayOutline(segments = 6): Vec2[] {
  const hl = TURN.bayHalfLength;
  const inner = TURN.roadHalfWidth - 0.25;
  const outer = TURN.roadHalfWidth + TURN.bayDepth;
  const r = BAY_CORNER_RADIUS;
  const pts: Vec2[] = [
    [-hl, inner],
    [hl, inner],
  ];
  // Outer edge, counter-clockwise: round the far corner, across, round the near corner.
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * (Math.PI / 2);
    pts.push([hl - r + Math.cos(t) * r, outer - r + Math.sin(t) * r]);
  }
  for (let i = 0; i <= segments; i++) {
    const t = Math.PI / 2 + (i / segments) * (Math.PI / 2);
    pts.push([-(hl - r) + Math.cos(t) * r, outer - r + Math.sin(t) * r]);
  }
  return pts;
}

/** Whether a world point lies on the bay paving (`margin` grows or shrinks it). */
export function onTurningBay(bay: TurningBay, x: number, z: number, margin = 0) {
  const dx = x - bay.access[0];
  const dz = z - bay.access[1];
  const a = Math.abs(dx * bay.along[0] + dz * bay.along[1] - BAY_SHIFT);
  const o = dx * bay.out[0] + dz * bay.out[1];
  const hl = TURN.bayHalfLength + margin;
  const outer = TURN.roadHalfWidth + TURN.bayDepth + margin;
  const r = BAY_CORNER_RADIUS;
  if (o < 0 || a > hl || o > outer) return false;
  // Rounded outer corners.
  const ca = a - (hl - r);
  const co = o - (outer - r);
  return ca <= 0 || co <= 0 || Math.hypot(ca, co) <= r;
}

/**
 * Reserved area for a shelter kerb: centred on the turn-round sweep and large
 * enough that a van waiting outside it never stands in the sweep.
 */
export function turnZone(bay: TurningBay): { x: number; z: number; r: number } {
  const R = TURN.radius;
  // Sweep of the van centre, local frame (x towards the kerb, y along arrival).
  const minX = TURN.lane - 2 * R;
  const maxY = TURN.leadIn + R;
  const minY = TURN.leadIn - 2 * R * Math.sin(CLOSING);
  const cx = (TURN.lane + minX) / 2;
  const cy = (maxY + minY) / 2;
  const reach = Math.max(
    Math.hypot(TURN.lane - cx, 0 - cy),
    Math.hypot(-TURN.lane - cx, minY - cy),
    Math.hypot(minX - cx, TURN.leadIn - cy),
    Math.hypot(TURN.lane - R - cx, maxY - cy),
  );
  // `out` points away from the kerb, so local x maps to -out.
  return {
    x: bay.access[0] - bay.out[0] * cx + bay.along[0] * cy,
    z: bay.access[1] - bay.out[1] * cx + bay.along[1] * cy,
    r: reach + 0.75,
  };
}

/** The bay outline in world coordinates (x, z), for drawing the paving. */
export function bayOutlineWorld(bay: TurningBay): Vec2[] {
  const reach = TURN.roadHalfWidth + TURN.bayDepth / 2;
  return bayOutline().map(([a, o]) => [
    bay.center[0] + bay.along[0] * a + bay.out[0] * (o - reach),
    bay.center[1] + bay.along[1] * a + bay.out[1] * (o - reach),
  ]);
}
