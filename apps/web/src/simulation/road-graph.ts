/**
 * Road network graph built from the village road segments. Routes for vans are
 * computed by shortest path over this graph, so vehicles only ever travel on
 * roads, never across buildings or terrain.
 */
import { ROADS, routeAroundRoundabout } from "@/components/scene/village-layout";

import type { Coordinates3D } from "@/types/domain";

export type Vec2 = [number, number];

interface Edge {
  to: string;
  length: number;
}

const key = ([x, z]: Vec2) => `${x.toFixed(3)},${z.toFixed(3)}`;

function segmentParam(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  return lenSq === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq;
}

function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Intersection parameter (on segment a) of two segments, or null. */
function intersect(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): number | null {
  const r: Vec2 = [a1[0] - a0[0], a1[1] - a0[1]];
  const s: Vec2 = [b1[0] - b0[0], b1[1] - b0[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) < 1e-9) return null; // parallel
  const qp: Vec2 = [b0[0] - a0[0], b0[1] - a0[1]];
  const t = (qp[0] * s[1] - qp[1] * s[0]) / denom;
  const u = (qp[0] * r[1] - qp[1] * r[0]) / denom;
  const eps = 1e-6;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return Math.min(1, Math.max(0, t));
}

/** Closest point on the road network to `p`, with the segment index and parameter. */
export function nearestRoadPoint(p: Vec2) {
  let best = { point: p, seg: 0, t: 0, dist: Infinity };
  ROADS.forEach((road, seg) => {
    const t = Math.min(1, Math.max(0, segmentParam(p, road.from, road.to)));
    const point = lerp2(road.from, road.to, t);
    const dist = Math.hypot(point[0] - p[0], point[1] - p[1]);
    if (dist < best.dist) best = { point, seg, t, dist };
  });
  return best;
}

/** Point on the road in front of a building's entrance (its local +Z side). */
export function buildingAccessPoint(coords: Coordinates3D, rotationY = 0): Vec2 {
  const front: Vec2 = [coords[0] + Math.sin(rotationY) * 1.2, coords[2] + Math.cos(rotationY) * 1.2];
  return nearestRoadPoint(front).point;
}

function buildGraph(extraPoints: Vec2[]) {
  // Split points along every segment: endpoints, crossings and access points.
  const splits: number[][] = ROADS.map(() => [0, 1]);
  ROADS.forEach((a, i) => {
    ROADS.forEach((b, j) => {
      if (i === j) return;
      const t = intersect(a.from, a.to, b.from, b.to);
      if (t !== null) splits[i].push(t);
    });
  });
  for (const p of extraPoints) {
    const { seg, t } = nearestRoadPoint(p);
    splits[seg].push(t);
  }

  const adjacency = new Map<string, Edge[]>();
  const coords = new Map<string, Vec2>();
  const addEdge = (p: Vec2, q: Vec2) => {
    const kp = key(p);
    const kq = key(q);
    if (kp === kq) return;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    coords.set(kp, p);
    coords.set(kq, q);
    if (!adjacency.has(kp)) adjacency.set(kp, []);
    if (!adjacency.has(kq)) adjacency.set(kq, []);
    adjacency.get(kp)!.push({ to: kq, length });
    adjacency.get(kq)!.push({ to: kp, length });
  };

  ROADS.forEach((road, i) => {
    const ts = [...new Set(splits[i].map((t) => Math.round(t * 1e6) / 1e6))].toSorted((x, y) => x - y);
    for (let k = 0; k < ts.length - 1; k++) {
      addEdge(lerp2(road.from, road.to, ts[k]), lerp2(road.from, road.to, ts[k + 1]));
    }
  });

  return { adjacency, coords };
}

/** Shortest road path between two points on the network (Dijkstra). */
export function shortestRoadPath(from: Vec2, to: Vec2): Vec2[] {
  const start = nearestRoadPoint(from).point;
  const goal = nearestRoadPoint(to).point;
  const { adjacency, coords } = buildGraph([start, goal]);
  const startKey = key(start);
  const goalKey = key(goal);

  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string>();
  const open = new Set<string>([startKey]);

  while (open.size > 0) {
    let current = "";
    let currentDist = Infinity;
    for (const k of open) {
      const d = dist.get(k) ?? Infinity;
      if (d < currentDist) {
        currentDist = d;
        current = k;
      }
    }
    open.delete(current);
    if (current === goalKey) break;
    for (const edge of adjacency.get(current) ?? []) {
      const nd = currentDist + edge.length;
      if (nd < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nd);
        prev.set(edge.to, current);
        open.add(edge.to);
      }
    }
  }

  if (!dist.has(goalKey)) return [start, goal];
  const path: Vec2[] = [];
  for (let k: string | undefined = goalKey; k; k = prev.get(k)) {
    path.unshift(coords.get(k)!);
    if (k === startKey) break;
  }
  return path;
}

/** Road route with the central roundabout replaced by an arc around the island. */
export function vehicleRoute(from: Vec2, to: Vec2): Vec2[] {
  const path = shortestRoadPath(from, to);
  return routeAroundRoundabout(path.map(([x, z]) => [x, 0, z] as Coordinates3D)).map(([x, , z]) => [x, z] as Vec2);
}
