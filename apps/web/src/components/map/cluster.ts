/**
 * Greedy screen-space clustering: points closer than `radius` pixels to a
 * cluster's first member join that cluster. Deterministic (input order) and
 * cheap for the few dozen places an operation has; recomputed on zoom.
 */
export interface ScreenPoint<T> {
  x: number;
  y: number;
  item: T;
}

export interface Cluster<T> {
  x: number;
  y: number;
  items: T[];
}

export function clusterPoints<T>(points: ScreenPoint<T>[], radius: number): Cluster<T>[] {
  const clusters: (Cluster<T> & { ax: number; ay: number })[] = [];
  for (const p of points) {
    const hit = clusters.find((c) => Math.hypot(c.ax - p.x, c.ay - p.y) < radius);
    if (hit) {
      hit.items.push(p.item);
      const n = hit.items.length;
      hit.x += (p.x - hit.x) / n;
      hit.y += (p.y - hit.y) / n;
    } else {
      clusters.push({ x: p.x, y: p.y, ax: p.x, ay: p.y, items: [p.item] });
    }
  }
  return clusters.map(({ x, y, items }) => ({ x, y, items }));
}

/** Marker diameter for a shelter, by how many people it houses. */
export function shelterMarkerSize(occupancy: number) {
  return Math.round(Math.min(40, Math.max(24, 22 + Math.sqrt(Math.max(0, occupancy)) * 1.9)));
}
