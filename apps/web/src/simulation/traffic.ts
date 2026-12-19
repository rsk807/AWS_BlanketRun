import { ROADS, ROUNDABOUT, distanceToRoadEdge } from "@/components/scene/village-layout";

import { buildingAccessPoint, vehicleRoute, type Vec2 } from "./road-graph";
import { TURN, shelterTurningBay, turnRoundPath, turnZone, type TurningBay } from "./turning-bay";

/**
 * Deterministic delivery-van simulation for the demonstration scenario.
 *
 * Each van has a fixed origin depot, destination shelter and departure time.
 * It waits at the depot kerb, follows the shortest road route, unloads at the
 * shelter kerb, then drives back and parks at its depot.
 *
 * Collision safety comes from three layers:
 *  1. Junction reservations: the roundabout and every T-junction are zones
 *     that one van holds at a time. Vans request a zone ahead of time and stop
 *     at its edge until it is free, so crossing paths never meet.
 *  2. Car following: vans keep a braking-distance gap to anything ahead in
 *     their lane, including vans that are stopped or parked.
 *  3. A hard footprint check: a move that would make two vans' rectangles
 *     overlap is not taken. Whatever else happens, vans never intersect.
 *
 * Pure logic with no React or three.js, so every run is identical.
 */
import type { Delivery, DonationCentre, Shelter } from "@/types/domain";

export type SimPhase = "waiting" | "outbound" | "unloading" | "returning" | "parked";

export interface Polyline {
  points: Vec2[];
  cumulative: number[];
  length: number;
}

interface Zone {
  x: number;
  z: number;
  r: number;
  holder: string | null;
}

/** Stretch of a polyline (by distance) that lies inside a junction zone. */
interface ZoneSpan {
  zone: number;
  enter: number;
  exit: number;
}

interface DepotInfo {
  access: Vec2;
  /** Direction a returning van is travelling when it reaches the depot. */
  arriveDir: Vec2;
  parkingSlots: number;
}

export interface VehicleState {
  id: string;
  priority: number;
  departAt: number;
  cruise: number;
  depotId: string;
  shelterId: string;
  /** False until the driver has boarded; the van never leaves without them. */
  ready: boolean;
  /** Set once a shelter receiver has come out for this van's delivery. */
  served: boolean;
  outbound: Polyline;
  inbound: Polyline;
  spans: ZoneSpan[];
  held: number[];
  phase: SimPhase;
  /** Distance travelled along the active polyline. */
  s: number;
  speed: number;
  /** Seconds left while unloading. */
  dwell: number;
  braking: boolean;
  /** World pose, lane offset applied. */
  x: number;
  z: number;
  yaw: number;
  laneX: number;
  laneZ: number;
  /**
   * Turn-round sweep through the shelter's turning bay, driven before the
   * return route. Points are the van's own path (no lane offset).
   */
  turn: Polyline | null;
  turnS: number;
  /** True once every junction area the turn-round sweeps through is reserved. */
  turnReserved: boolean;
  /** Total wheel rotation, for rendering. */
  wheelAngle: number;
}

export interface TrafficWorld {
  vehicles: VehicleState[];
  zones: Zone[];
  depots: Map<string, DepotInfo>;
  routeBack: Map<string, Vec2[]>;
  /** Turning bay at each shelter, by shelter id. */
  bays: Map<string, TurningBay>;
}

export type SimEvent =
  | { type: "departed"; id: string }
  | { type: "arrived"; id: string }
  | { type: "delivered"; id: string }
  | { type: "returned"; id: string };

export const SIM = {
  accel: 1.4,
  decel: 2.4,
  // Lane centres 1.1 apart: oncoming vans (0.92 wide) pass with room to
  // spare, even while one is still straightening out of a turn.
  laneOffset: 0.55,
  // Long enough for a receiver to walk out, collect and step clear before the van turns round.
  unloadSeconds: 6,
  /** Centre-to-centre gap at which a van stops behind another. */
  stopGap: 2.35,
  lookAhead: 4.5,
  cornerSpeed: 1.3,
  roundaboutSpeed: 1.6,
  wheelRadius: 0.17,
  vanLength: 1.98,
  vanWidth: 0.92,
  /** Spacing between vans queued or parked at a depot kerb. */
  kerbSpacing: 2.6,
  /** Distance before a zone at which a van asks to reserve it. */
  zoneRequest: 3.6,
  /** Centre-to-zone-edge distance kept while waiting (front bumper ~0.7 short). */
  zoneHold: 1.7,
  /**
   * Half-length of the window over which the route is averaged to place the
   * van: turns become continuous curves instead of instant changes of heading
   * at the polyline corners.
   */
  cornerSmoothing: 1.6,
} as const;

/* ------------------------------------------------------------------------ */
/* Geometry helpers                                                          */
/* ------------------------------------------------------------------------ */

function makePolyline(points: Vec2[]): Polyline {
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    cumulative.push(cumulative[i - 1] + Math.hypot(bx - ax, bz - az));
  }
  return { points, cumulative, length: cumulative[cumulative.length - 1] };
}

/** Position and unit direction at distance `s` along a polyline. */
export function samplePolyline(line: Polyline, s: number) {
  const d = Math.min(Math.max(s, 0), line.length);
  let i = 1;
  while (i < line.cumulative.length - 1 && line.cumulative[i] < d) i++;
  const a = line.points[i - 1];
  const b = line.points[i] ?? a;
  const segLen = line.cumulative[i] - line.cumulative[i - 1] || 1;
  const t = (d - line.cumulative[i - 1]) / segLen;
  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    dx: (b[0] - a[0]) / segLen,
    dz: (b[1] - a[1]) / segLen,
  };
}

const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};

/** How far one can go from `p` along `dir` while staying well inside a road. */
function roadRoom(p: Vec2, dir: Vec2, max = 30) {
  let d = 0;
  while (d < max) {
    const next = d + 0.2;
    if (distanceToRoadEdge(p[0] + dir[0] * next, p[1] + dir[1] * next) > -0.9) break;
    d = next;
  }
  return d;
}

/** Speed limit ahead of sharp turns and on the roundabout. */
function speedCap(line: Polyline, s: number, cruise: number) {
  let cap = cruise;
  const here = samplePolyline(line, s);
  for (const ahead of [1.2, 2.4]) {
    const next = samplePolyline(line, s + ahead);
    const dot = here.dx * next.dx + here.dz * next.dz;
    if (dot < 0.8) cap = Math.min(cap, SIM.cornerSpeed + (dot + 1) * 0.4);
  }
  if (Math.hypot(here.x, here.z) < ROUNDABOUT.outer + 1.2) cap = Math.min(cap, SIM.roundaboutSpeed);
  return cap;
}

/**
 * Corners of a van's footprint. Inflated more along its length (bumpers) than
 * across it, so vans in adjacent lanes are never mistaken for touching.
 */
function footprint(x: number, z: number, yaw: number) {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const hl = SIM.vanLength / 2 + 0.06;
  const hw = SIM.vanWidth / 2 + 0.02;
  return [
    [x + fx * hl + fz * hw, z + fz * hl - fx * hw],
    [x + fx * hl - fz * hw, z + fz * hl + fx * hw],
    [x - fx * hl - fz * hw, z - fz * hl + fx * hw],
    [x - fx * hl + fz * hw, z - fz * hl - fx * hw],
  ];
}

/** Separating-axis test for two convex quads. */
function quadsOverlap(p: number[][], q: number[][]) {
  for (const poly of [p, q]) {
    for (let i = 0; i < 4; i++) {
      const [x1, z1] = poly[i];
      const [x2, z2] = poly[(i + 1) % 4];
      const ax = z1 - z2;
      const az = x2 - x1;
      let pMin = Infinity;
      let pMax = -Infinity;
      let qMin = Infinity;
      let qMax = -Infinity;
      for (const [x, z] of p) {
        const d = x * ax + z * az;
        pMin = Math.min(pMin, d);
        pMax = Math.max(pMax, d);
      }
      for (const [x, z] of q) {
        const d = x * ax + z * az;
        qMin = Math.min(qMin, d);
        qMax = Math.max(qMax, d);
      }
      if (pMax < qMin || qMax < pMin) return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------------ */
/* Junction zones                                                            */
/* ------------------------------------------------------------------------ */

/**
 * Reserved areas: the roundabout, every T-junction, and a turnaround area at
 * each shelter kerb (a van holds it while unloading and turning round).
 */
function buildZones(bays: TurningBay[]): Zone[] {
  const zones: Zone[] = [{ x: 0, z: 0, r: ROUNDABOUT.outer + 0.4, holder: null }];
  for (const bay of bays) zones.push({ ...turnZone(bay), holder: null });
  for (let i = 0; i < ROADS.length; i++) {
    for (let j = i + 1; j < ROADS.length; j++) {
      const p = segmentIntersection(ROADS[i].from, ROADS[i].to, ROADS[j].from, ROADS[j].to);
      if (!p || Math.hypot(p[0], p[1]) < ROUNDABOUT.outer + 1) continue;
      zones.push({ x: p[0], z: p[1], r: 2.1, holder: null });
    }
  }
  return zones;
}

function segmentIntersection(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): Vec2 | null {
  const r: Vec2 = [a1[0] - a0[0], a1[1] - a0[1]];
  const s: Vec2 = [b1[0] - b0[0], b1[1] - b0[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) < 1e-9) return null;
  const qp: Vec2 = [b0[0] - a0[0], b0[1] - a0[1]];
  const t = (qp[0] * s[1] - qp[1] * s[0]) / denom;
  const u = (qp[0] * r[1] - qp[1] * r[0]) / denom;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  return [a0[0] + r[0] * t, a0[1] + r[1] * t];
}

function zoneSpans(line: Polyline, zones: Zone[]): ZoneSpan[] {
  const spans: ZoneSpan[] = [];
  zones.forEach((zone, zi) => {
    let enter = -1;
    for (let s = 0; s <= line.length + 0.05; s += 0.1) {
      const p = samplePolyline(line, s);
      const inside = Math.hypot(p.x - zone.x, p.z - zone.z) < zone.r;
      if (inside && enter < 0) enter = s;
      if (!inside && enter >= 0) {
        spans.push({ zone: zi, enter, exit: s });
        enter = -1;
      }
    }
    if (enter >= 0) spans.push({ zone: zi, enter, exit: line.length });
  });
  return spans.toSorted((a, b) => a.enter - b.enter);
}

/* ------------------------------------------------------------------------ */
/* Scenario setup                                                            */
/* ------------------------------------------------------------------------ */

export function createTraffic(deliveries: Delivery[], centres: DonationCentre[], shelters: Shelter[]): TrafficWorld {
  const bays = new Map(shelters.map((sh) => [sh.id, shelterTurningBay(sh.coordinates, sh.rotationY)]));
  const zones = buildZones([...bays.values()]);
  const depots = new Map<string, DepotInfo>();
  const routeBack = new Map<string, Vec2[]>();
  const vehicles: VehicleState[] = [];

  // Queue order per depot: earliest departure at the front of the kerb.
  const byDepot = new Map<string, Delivery[]>();
  for (const d of deliveries) byDepot.set(d.centreId, [...(byDepot.get(d.centreId) ?? []), d]);
  for (const list of byDepot.values()) list.sort((a, b) => a.departAt - b.departAt);

  deliveries.forEach((delivery, priority) => {
    const centre = centres.find((c) => c.id === delivery.centreId);
    const shelter = shelters.find((s) => s.id === delivery.shelterId);
    if (!centre || !shelter) return;

    const access = buildingAccessPoint(centre.coordinates, centre.rotationY);
    const shelterAccess = buildingAccessPoint(shelter.coordinates, shelter.rotationY);
    const route = vehicleRoute(access, shelterAccess);
    const back = vehicleRoute(shelterAccess, access);
    routeBack.set(delivery.id, back);

    if (!depots.has(centre.id)) {
      const lastA = back[back.length - 2] ?? shelterAccess;
      const arriveDir = unit([access[0] - lastA[0], access[1] - lastA[1]]);
      const roomSlots = Math.floor(roadRoom(access, arriveDir) / SIM.kerbSpacing) + 1;
      depots.set(centre.id, {
        access,
        arriveDir,
        // Never more slots than this depot has vans, so nobody parks far away.
        parkingSlots: Math.min(roomSlots, byDepot.get(centre.id)?.length ?? 1),
      });
    }

    // Kerb queue: use road behind the access point first, overflow forward.
    const queue = byDepot.get(centre.id) ?? [delivery];
    const rank = queue.indexOf(delivery);
    const outDir = unit([(route[1] ?? shelterAccess)[0] - access[0], (route[1] ?? shelterAccess)[1] - access[1]]);
    const behind = Math.floor(roadRoom(access, [-outDir[0], -outDir[1]]) / SIM.kerbSpacing);
    const forward = Math.max(0, queue.length - (behind + 1));
    const startOffset = (forward - rank) * SIM.kerbSpacing;
    const outboundPoints: Vec2[] =
      startOffset < 0 ? [[access[0] + outDir[0] * startOffset, access[1] + outDir[1] * startOffset], ...route] : route;
    const outbound = makePolyline(outboundPoints);
    const initialS = Math.max(0, startOffset);

    const v: VehicleState = {
      id: delivery.id,
      priority,
      departAt: delivery.departAt,
      cruise: delivery.cruiseSpeed,
      depotId: centre.id,
      shelterId: shelter.id,
      ready: true,
      served: false,
      outbound,
      inbound: makePolyline(back),
      spans: zoneSpans(outbound, zones),
      held: [],
      phase: "waiting",
      s: initialS,
      speed: 0,
      dwell: 0,
      braking: false,
      x: 0,
      z: 0,
      yaw: 0,
      laneX: 0,
      laneZ: 0,
      turn: null,
      turnS: 0,
      turnReserved: false,
      wheelAngle: 0,
    };
    const pose = computePose(v, 0);
    Object.assign(v, pose);
    vehicles.push(v);
  });

  return { vehicles, zones, depots, routeBack, bays };
}

/* ------------------------------------------------------------------------ */
/* Simulation step                                                           */
/* ------------------------------------------------------------------------ */

function activeLine(v: VehicleState) {
  return v.phase === "returning" || v.phase === "parked" ? v.inbound : v.outbound;
}

/** Fraction of the outbound leg completed (1 once unloading or later). */
export function deliveryProgress(v: VehicleState) {
  if (v.phase === "waiting") return 0;
  if (v.phase === "outbound") return Math.min(1, v.s / v.outbound.length);
  return 1;
}

/** Speed limit from vans ahead in the same lane, moving or stopped. */
function followLimit(v: VehicleState, all: VehicleState[]) {
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  let limit = Infinity;
  let blockedByParked = false;
  for (const other of all) {
    if (other === v) continue;
    const dx = other.x - v.x;
    const dz = other.z - v.z;
    const ahead = dx * fx + dz * fz;
    const lateral = Math.abs(dx * fz - dz * fx);
    if (ahead <= 0 || ahead > SIM.lookAhead || lateral > 0.8) continue;
    const sameDirection = Math.sin(other.yaw) * fx + Math.cos(other.yaw) * fz > 0.3;
    const stopped =
      other.phase === "waiting" || other.phase === "unloading" || other.phase === "parked" || other.speed < 0.1;
    if (!sameDirection && !stopped) continue; // crossing traffic is handled by zone reservations
    const room = ahead - SIM.stopGap;
    limit = Math.min(limit, room <= 0 ? 0 : Math.sqrt(2 * SIM.decel * room));
    if (other.phase === "parked" && room <= 0.1) blockedByParked = true;
  }
  return { limit, blockedByParked };
}

/** Releases held zones whose span the van's tail has fully cleared. */
function releasePassed(v: VehicleState, world: TrafficWorld) {
  v.held = v.held.filter((zi) => {
    const span = v.spans.find((sp) => sp.zone === zi && sp.exit + SIM.vanLength * 0.6 > v.s);
    if (span) return true;
    if (world.zones[zi].holder === v.id) world.zones[zi].holder = null;
    return false;
  });
}

/**
 * Reserve upcoming zones; returns the speed limit while waiting for one.
 *
 * Zones that follow each other too closely to wait in between (for example
 * the roundabout and a shelter kerb just beyond it) are reserved together, all
 * or nothing. A van therefore never holds one zone while waiting for the
 * next, which is what rules out circular waits.
 */
function zoneLimit(v: VehicleState, world: TrafficWorld) {
  releasePassed(v, world);
  const pending = v.spans.filter((sp) => sp.exit + SIM.vanLength * 0.6 > v.s && !v.held.includes(sp.zone));
  if (pending.length === 0) return Infinity;
  const first = pending[0];
  if (first.enter - v.s > SIM.zoneRequest) return Infinity; // nothing to reserve yet

  // The chain: the next span plus any that start before there is room to stop.
  const chain = [first];
  for (const next of pending.slice(1)) {
    const prev = chain[chain.length - 1];
    if (next.enter - prev.exit > SIM.stopGap + SIM.vanLength) break;
    chain.push(next);
  }
  const last = chain[chain.length - 1];

  const allFree = chain.every((sp) => {
    const holder = world.zones[sp.zone].holder;
    return holder === null || holder === v.id;
  });
  // Only the front van of a queue may reserve, and only when it can also
  // leave the last zone again ("don't block the box").
  if (allFree && laneClear(v, v.s + SIM.vanLength / 2, first.enter, world) && exitClear(v, last, world)) {
    for (const sp of chain) {
      world.zones[sp.zone].holder = v.id;
      if (!v.held.includes(sp.zone)) v.held.push(sp.zone);
    }
    return Infinity;
  }
  const room = first.enter - SIM.zoneHold - v.s;
  return room <= 0 ? 0 : Math.sqrt(2 * SIM.decel * room);
}

/** True when no other van sits in `v`'s own lane between distances `from` and `to`. */
function laneClear(v: VehicleState, from: number, to: number, world: TrafficWorld) {
  const line = activeLine(v);
  const end = Math.min(line.length, to);
  for (let s = Math.max(0, from); s <= end + 1e-6; s += 0.5) {
    const p = samplePolyline(line, s);
    const lx = p.x - p.dz * SIM.laneOffset;
    const lz = p.z + p.dx * SIM.laneOffset;
    for (const other of world.vehicles) {
      if (other === v) continue;
      // Within 0.8 of our lane centre means the same lane (lanes are 1.1 apart).
      if (Math.hypot(other.x - lx, other.z - lz) < 0.8) return false;
    }
  }
  return true;
}

/**
 * True when `v` could stop behind anything beyond the zone with its rear
 * clear of the zone (stopping gap plus just over half a van), so it can never
 * end up stopped inside the junction.
 */
function exitClear(v: VehicleState, span: ZoneSpan, world: TrafficWorld) {
  const line = activeLine(v);
  const needed = SIM.stopGap + SIM.vanLength * 0.55;
  for (const other of world.vehicles) {
    if (other === v) continue;
    // Project the other van onto our lane just beyond the zone.
    let best = Infinity;
    let along = 0;
    for (let s = span.exit; s <= Math.min(line.length, span.exit + needed + 1); s += 0.25) {
      const p = samplePolyline(line, s);
      const d = Math.hypot(other.x - (p.x - p.dz * SIM.laneOffset), other.z - (p.z + p.dx * SIM.laneOffset));
      if (d < best) {
        best = d;
        along = s - span.exit;
      }
    }
    if (best < 0.8 && along < needed) return false;
  }
  return true;
}

function releaseAll(v: VehicleState, world: TrafficWorld) {
  for (const zi of v.held) if (world.zones[zi].holder === v.id) world.zones[zi].holder = null;
  v.held = [];
}

function startReturn(v: VehicleState, world: TrafficWorld) {
  const depot = world.depots.get(v.depotId);
  let back = world.routeBack.get(v.id) ?? v.inbound.points;

  // Turn round through the bay across the road, then pick up the return route
  // on the centreline level with where the sweep ends.
  const bay = world.bays.get(v.shelterId);
  const heading: Vec2 = [Math.sin(v.yaw), Math.cos(v.yaw)];
  const kerbSide: Vec2 = [-heading[1], heading[0]];
  v.turn = null;
  v.turnS = 0;
  v.turnReserved = false;
  if (bay && kerbSide[0] * -bay.out[0] + kerbSide[1] * -bay.out[1] > 0.9 && back.length > 1) {
    // Start exactly where the van stands (its lane position at the kerb).
    const origin: Vec2 = [v.x - kerbSide[0] * TURN.lane, v.z - kerbSide[1] * TURN.lane];
    const sweep = turnRoundPath(origin, heading, kerbSide);
    const firstLeg = Math.hypot(back[1][0] - back[0][0], back[1][1] - back[0][1]);
    if (firstLeg > sweep.rejoinDistance + 0.3) {
      v.turn = makePolyline(sweep.points);
      back = [sweep.rejoin, ...back.slice(1)];
    }
  }

  let points = back;
  // Every van heads for the far end of the depot kerb and parks behind
  // whoever is already there, so the queue fills from the far end whatever
  // order vans arrive in and never backs up towards a junction.
  const extend = depot ? (depot.parkingSlots - 1) * SIM.kerbSpacing : 0;
  if (depot && extend > 0) {
    points = [...back, [depot.access[0] + depot.arriveDir[0] * extend, depot.access[1] + depot.arriveDir[1] * extend]];
  }
  v.inbound = makePolyline(points);
  v.spans = zoneSpans(v.inbound, world.zones);
  v.phase = "returning";
  v.s = 0;
  // Keep the turnaround area we are standing in; drop anything else.
  const standingIn = new Set(v.spans.filter((sp) => sp.enter <= 0.05).map((sp) => sp.zone));
  v.held = v.held.filter((zi) => {
    if (standingIn.has(zi)) return true;
    if (world.zones[zi].holder === v.id) world.zones[zi].holder = null;
    return false;
  });
}

/**
 * Advances every vehicle by `dt` seconds at simulation time `time`, in fixed
 * priority order so results are deterministic.
 */
export function stepTraffic(world: TrafficWorld, dt: number, time: number): SimEvent[] {
  const events: SimEvent[] = [];
  const { vehicles } = world;

  for (const v of vehicles) {
    if (v.phase === "waiting" && v.ready && time >= v.departAt) {
      v.phase = "outbound";
      events.push({ type: "departed", id: v.id });
    }

    if (v.phase === "unloading") {
      v.dwell -= dt;
      if (v.dwell <= 0) {
        startReturn(v, world);
        events.push({ type: "delivered", id: v.id });
      }
    }

    if (v.phase !== "outbound" && v.phase !== "returning") {
      v.speed = 0;
      v.braking = v.phase === "unloading";
      Object.assign(v, computePose(v, dt));
      continue;
    }

    if (v.turn) {
      stepTurn(v, world, dt);
      continue;
    }

    const line = activeLine(v);
    const remaining = line.length - v.s;
    const follow = followLimit(v, vehicles);
    const target = Math.min(
      speedCap(line, v.s, v.cruise),
      Math.sqrt(2 * SIM.decel * Math.max(0, remaining)),
      follow.limit,
      zoneLimit(v, world),
    );
    const delta = target - v.speed;
    v.braking = delta < -0.05 || target < 0.05;
    let speed = Math.max(0, v.speed + Math.min(SIM.accel * dt, Math.max(-SIM.decel * 2 * dt, delta)));

    // Hard safety check: never take a step that makes two footprints overlap.
    const prevS = v.s;
    v.s = Math.min(line.length, v.s + speed * dt);
    const pose = computePose(v, dt);
    const mine = footprint(pose.x, pose.z, pose.yaw);
    const collides = vehicles.some(
      (o) =>
        o !== v &&
        quadsOverlap(mine, footprint(o.x, o.z, o.yaw)) &&
        !quadsOverlap(footprint(v.x, v.z, v.yaw), footprint(o.x, o.z, o.yaw)),
    );
    if (collides) {
      v.s = prevS;
      speed = 0;
      v.braking = true;
    } else {
      Object.assign(v, pose);
    }
    v.speed = speed;
    v.wheelAngle += (speed * dt) / SIM.wheelRadius;

    // A returning van that reaches parked vans at its depot parks behind them.
    const parkBehind = v.phase === "returning" && follow.blockedByParked && line.length - v.s < 14;
    if ((line.length - v.s < 0.02 || parkBehind) && v.speed < 0.05) {
      v.speed = 0;
      // At a shelter the van keeps its turnaround area until it has turned round
      // (see startReturn); back at the depot it no longer needs anything.
      if (v.phase === "returning") releaseAll(v, world);
      if (v.phase === "outbound") {
        v.phase = "unloading";
        v.dwell = SIM.unloadSeconds;
        events.push({ type: "arrived", id: v.id });
      } else {
        v.phase = "parked";
        events.push({ type: "returned", id: v.id });
      }
    }
  }

  return events;
}

/** Spacing of the precomputed lane-path samples, in route distance. */
const SMOOTH_STEP = 0.1;
const laneCache = new WeakMap<Polyline, Vec2[]>();

/**
 * Right-hand lane line for a route: every vertex offset by the lane width
 * along the mitre of its two segments, so straight stretches sit exactly in
 * the lane and corners stay corners (never loops) on the inside of a turn.
 */
function laneVertices(line: Polyline): Vec2[] {
  const pts = line.points;
  const dirAt = (k: number): Vec2 => {
    const a = pts[Math.max(0, Math.min(pts.length - 2, k))];
    const b = pts[Math.max(1, Math.min(pts.length - 1, k + 1))] ?? a;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  };
  return pts.map((p, k) => {
    const d1 = dirAt(k - 1);
    const d2 = dirAt(k);
    const n1: Vec2 = [-d1[1], d1[0]];
    const n2: Vec2 = [-d2[1], d2[0]];
    const dot = 1 + d1[0] * d2[0] + d1[1] * d2[1];
    // Near-reversals have no sensible mitre; use the outgoing normal.
    const m: Vec2 = dot < 0.3 ? n2 : [(n1[0] + n2[0]) / dot, (n1[1] + n2[1]) / dot];
    return [p[0] + m[0] * SIM.laneOffset, p[1] + m[1] * SIM.laneOffset];
  });
}

/**
 * The van's actual path for a route: the lane line sampled every SMOOTH_STEP
 * of route distance and averaged over a window, so every corner becomes a
 * continuous curve. Computed once per route.
 */
function lanePath(line: Polyline): Vec2[] {
  const cached = laneCache.get(line);
  if (cached) return cached;
  const verts = laneVertices(line);
  const { points, cumulative } = line;
  const rawAt = (s: number): Vec2 => {
    if (points.length < 2) return verts[0];
    let k = 1;
    while (k < cumulative.length - 1 && cumulative[k] < s) k++;
    const segLen = cumulative[k] - cumulative[k - 1] || 1;
    const t = Math.min(1, Math.max(0, (s - cumulative[k - 1]) / segLen));
    const a = verts[k - 1];
    const b = verts[k];
    // A very short segment on the inside of a corner can flip; pin it to its middle.
    const cd: Vec2 = [points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]];
    if ((b[0] - a[0]) * cd[0] + (b[1] - a[1]) * cd[1] <= 0) return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const n = Math.max(1, Math.ceil(line.length / SMOOTH_STEP));
  const raw: Vec2[] = [];
  for (let i = 0; i <= n; i++) raw.push(rawAt(Math.min(line.length, i * SMOOTH_STEP)));
  const half = Math.round(SIM.cornerSmoothing / SMOOTH_STEP);
  const lane = raw.map((_, i): Vec2 => {
    // Narrow the window near the ends so start and stop positions stay exact.
    const m = Math.min(half, i, n - i);
    let x = 0;
    let z = 0;
    let total = 0;
    for (let k = -m; k <= m; k++) {
      const w = m + 1 - Math.abs(k); // triangular weights
      x += raw[i + k][0] * w;
      z += raw[i + k][1] * w;
      total += w;
    }
    return [x / total, z / total];
  });
  laneCache.set(line, lane);
  return lane;
}

/**
 * The exact path a van drives along a route (lane position, corners rounded),
 * sampled every `step` metres of route distance. For drawing the route.
 */
export function routeLanePath(line: Polyline): { points: Vec2[]; step: number } {
  return { points: lanePath(line), step: SMOOTH_STEP };
}

/** Central-difference direction of the lane path at sample `i`. */
function curveDir(pts: Vec2[], i: number): Vec2 {
  const a = pts[Math.max(0, i - 1)];
  const b = pts[Math.min(pts.length - 1, i + 1)];
  return [b[0] - a[0], b[1] - a[1]];
}

/**
 * Pose at the van's current distance: on the smoothed route, in its lane.
 * Position and heading are interpolated between curve samples, so both change
 * continuously and the van never twitches as it passes a route corner.
 */
function computePose(v: VehicleState, _dt: number) {
  const line = activeLine(v);
  const pts = lanePath(line);
  const f = Math.min(Math.max(v.s, 0), line.length) / SMOOTH_STEP;
  const i = Math.min(pts.length - 1, Math.floor(f));
  const j = Math.min(pts.length - 1, i + 1);
  const t = j === i ? 0 : f - i;
  const x = pts[i][0] + (pts[j][0] - pts[i][0]) * t;
  const z = pts[i][1] + (pts[j][1] - pts[i][1]) * t;
  // Heading follows the lane path itself, interpolated so it turns smoothly.
  const di = curveDir(pts, i);
  const dj = curveDir(pts, j);
  let dx = di[0] + (dj[0] - di[0]) * t;
  let dz = di[1] + (dj[1] - di[1]) * t;
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) {
    const p = samplePolyline(line, v.s);
    dx = p.dx;
    dz = p.dz;
  } else {
    dx /= len;
    dz /= len;
  }
  return { x, z, laneX: -dz * SIM.laneOffset, laneZ: dx * SIM.laneOffset, yaw: Math.atan2(dx, dz) };
}

/** Pose along the turn-round sweep (already the van's own path, so no lane offset). */
function turnPose(turn: Polyline, s: number) {
  const p = samplePolyline(turn, s);
  const a = samplePolyline(turn, Math.max(0, s - 0.1));
  const b = samplePolyline(turn, Math.min(turn.length, s + 0.1));
  return { x: p.x, z: p.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}

/**
 * Drives the turn-round sweep at walking pace, never into another van. The
 * van first reserves every junction area the sweep reaches, all at once, so
 * nothing can drive into the space it is turning through.
 */
function stepTurn(v: VehicleState, world: TrafficWorld, dt: number) {
  const turn = v.turn;
  if (!turn) return;
  const { vehicles, zones } = world;
  if (!v.turnReserved) {
    const needed = zones
      .map((zone, zi) => ({ zone, zi }))
      .filter(({ zone }) => turn.points.some(([x, z]) => Math.hypot(x - zone.x, z - zone.z) < zone.r + 0.6));
    if (!needed.every(({ zone }) => zone.holder === null || zone.holder === v.id)) {
      v.speed = 0;
      v.braking = true;
      return;
    }
    for (const { zone, zi } of needed) {
      zone.holder = v.id;
      if (!v.held.includes(zi)) v.held.push(zi);
    }
    v.turnReserved = true;
  }
  const remaining = turn.length - v.turnS;
  const target = Math.min(TURN.speed, Math.sqrt(2 * SIM.decel * Math.max(0, remaining) + 0.04));
  let speed = Math.max(0, v.speed + Math.min(SIM.accel * dt, Math.max(-SIM.decel * 2 * dt, target - v.speed)));
  const nextS = Math.min(turn.length, v.turnS + speed * dt);
  const pose = turnPose(turn, nextS);
  const mine = footprint(pose.x, pose.z, pose.yaw);
  const collides = vehicles.some(
    (o) =>
      o !== v &&
      quadsOverlap(mine, footprint(o.x, o.z, o.yaw)) &&
      !quadsOverlap(footprint(v.x, v.z, v.yaw), footprint(o.x, o.z, o.yaw)),
  );
  if (collides) {
    speed = 0;
  } else {
    v.turnS = nextS;
    v.x = pose.x;
    v.z = pose.z;
    v.yaw = pose.yaw;
  }
  v.speed = speed;
  v.braking = target < 0.3;
  v.wheelAngle += (speed * dt) / SIM.wheelRadius;
  if (v.turnS >= turn.length - 1e-4) {
    // Lined up in the opposite lane: carry on along the return route, keeping
    // only the areas the route itself starts in.
    v.turn = null;
    v.turnS = 0;
    v.s = 0;
    const standingIn = new Set(v.spans.filter((sp) => sp.enter <= 0.05).map((sp) => sp.zone));
    v.held = v.held.filter((zi) => {
      if (standingIn.has(zi)) return true;
      if (zones[zi].holder === v.id) zones[zi].holder = null;
      return false;
    });
  }
}
