import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { TURN, shelterTurningBay } from "@/simulation/turning-bay";
import { useVillageStore } from "@/store/village-store";

import { PLAZA_RADIUS, POND, distanceToRoadEdge, mulberry32, terrainHeight } from "./village-layout";

type TreeKind = "spruce" | "fir" | "pine";

interface Tier {
  radius: number;
  height: number;
  y: number;
}

const TREE_TIERS: Record<TreeKind, { trunk: [number, number, number]; tiers: Tier[] }> = {
  // Tall, narrow alpine spruce
  spruce: {
    trunk: [0.09, 0.14, 0.9],
    tiers: [
      { radius: 0.9, height: 1.5, y: 1.3 },
      { radius: 0.7, height: 1.3, y: 2.05 },
      { radius: 0.48, height: 1.05, y: 2.72 },
      { radius: 0.26, height: 0.65, y: 3.25 },
    ],
  },
  // Broad, layered fir
  fir: {
    trunk: [0.11, 0.16, 0.75],
    tiers: [
      { radius: 1.15, height: 1.35, y: 1.1 },
      { radius: 0.82, height: 1.2, y: 1.8 },
      { radius: 0.46, height: 0.95, y: 2.4 },
    ],
  },
  // Compact, heavily snow-laden pine
  pine: {
    trunk: [0.08, 0.12, 0.5],
    tiers: [
      { radius: 0.85, height: 1.5, y: 1.0 },
      { radius: 0.5, height: 0.9, y: 1.6 },
    ],
  },
};

const SNOW_LINE: Record<TreeKind, number> = { spruce: 0.58, fir: 0.54, pine: 0.4 };

const NEEDLE = new THREE.Color("#1f4a41");
const NEEDLE_DEEP = new THREE.Color("#163a34");
const SNOW = new THREE.Color("#eef4fb");
const BARK = new THREE.Color("#4a3426");

/** Deterministic noise in [0, 1) for tree shaping. */
function hash(...n: number[]) {
  let h = 0;
  for (const v of n) h = Math.sin(h * 1.7 + v * 12.9898 + 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/**
 * One merged, vertex-coloured geometry per tree type and variant: trunk plus
 * tiers whose rims are irregular and droop at the branch tips, with snow that
 * settles unevenly on the upper slopes and dusts the branches below.
 */
function buildTreeGeometry(kind: TreeKind, snowLine: number, variant: number) {
  const spec = TREE_TIERS[kind];
  const parts: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();

  const [rTop, rBottom, trunkH] = spec.trunk;
  const trunk = new THREE.CylinderGeometry(rTop, rBottom, trunkH, 6);
  const trunkColors = new Float32Array(trunk.attributes.position.count * 3);
  for (let i = 0; i < trunk.attributes.position.count; i++) trunkColors.set([BARK.r, BARK.g, BARK.b], i * 3);
  trunk.setAttribute("color", new THREE.BufferAttribute(trunkColors, 3));
  trunk.translate(0, trunkH / 2, 0);
  parts.push(trunk);

  spec.tiers.forEach((tier, idx) => {
    const segments = 11;
    const cone = new THREE.ConeGeometry(tier.radius, tier.height, segments, 4);
    const pos = cone.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const t = (y + tier.height / 2) / tier.height; // 0 at rim, 1 at tip
      const ang = Math.atan2(z, x);
      const sector = Math.round(((ang + Math.PI) / (Math.PI * 2)) * segments) % segments;
      // Irregular rim: branch tips reach out by different amounts and droop.
      const reach = 1 + (hash(variant, idx, sector) - 0.5) * 0.36 * (1 - t);
      const droop = t < 0.05 ? -hash(variant, idx, sector, 7) * 0.12 * tier.height : 0;
      pos.setXYZ(i, x * reach, y + droop, z * reach);

      // Snow line wanders per branch; a dusting reaches further down.
      const edge = snowLine - hash(variant, idx, sector, 3) * 0.22;
      let col: THREE.Color;
      if (t >= edge) col = SNOW;
      else {
        col = c.copy(NEEDLE_DEEP).lerp(NEEDLE, Math.min(1, t * 1.4 + idx * 0.1));
        if (t > edge - 0.18 && hash(variant, idx, sector, 11) > 0.45) col.lerp(SNOW, 0.45);
      }
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    cone.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    cone.rotateY(hash(variant, idx) * Math.PI);
    cone.translate(0, tier.y, 0);
    parts.push(cone);
  });

  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()));
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

interface TreeInstance {
  kind: TreeKind;
  x: number;
  z: number;
  y: number;
  scale: number;
  /** Width relative to height, so neighbouring trees differ in build. */
  girth: number;
  variant: number;
  rotY: number;
  lean: [number, number];
  shade: number;
}

interface Obstacle {
  x: number;
  z: number;
  r: number;
}

function scatterTrees(obstacles: Obstacle[]): TreeInstance[] {
  const rand = mulberry32(20251218);
  const trees: TreeInstance[] = [];
  const spacing = 2.4;
  const extent = 46;

  for (let gx = -extent; gx <= extent; gx += spacing) {
    for (let gz = -extent; gz <= extent; gz += spacing) {
      const x = gx + (rand() - 0.5) * spacing * 0.9;
      const z = gz + (rand() - 0.5) * spacing * 0.9;
      const d = Math.hypot(x, z);
      const roll = rand();

      // Density rises from a sparse village core to dense hillside forest.
      let p = d < 11 ? 0.05 : d < 17 ? 0.3 : d < 30 ? 0.78 : 0.6;
      // Keep the near (camera-facing) quadrant open so trees frame, not block, the town.
      if (x > 0 && z > 0 && d < 26) p *= 0.35;
      if (roll > p) continue;

      if (distanceToRoadEdge(x, z) < 1.4) continue;
      if (d < PLAZA_RADIUS + 1.4) continue;
      if (Math.hypot((x - POND.x) / (POND.rx + 1.2), (z - POND.z) / (POND.rz + 1.2)) < 1) continue;
      if (obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.r)) continue;

      const kindRoll = rand();
      const kind: TreeKind =
        d > 24 ? (kindRoll < 0.6 ? "spruce" : "fir") : kindRoll < 0.4 ? "spruce" : kindRoll < 0.72 ? "fir" : "pine";
      // Wide size range: saplings near the village, mature trees on the slopes.
      const scale = (0.58 + rand() * 0.85) * (d > 24 ? 1.25 : 1);
      const girth = 0.86 + rand() * 0.28;
      const variant = rand() < 0.5 ? 0 : 1;

      trees.push({
        kind,
        x,
        z,
        y: terrainHeight(x, z) - 0.05,
        scale,
        girth,
        variant,
        rotY: rand() * Math.PI * 2,
        lean: [(rand() - 0.5) * 0.06, (rand() - 0.5) * 0.06],
        shade: 0.82 + rand() * 0.18,
      });
    }
  }
  return trees;
}

function TreeBatch({
  kind,
  variant,
  trees,
  snowLine,
}: {
  kind: TreeKind;
  variant: number;
  trees: TreeInstance[];
  snowLine: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => buildTreeGeometry(kind, snowLine, variant), [kind, snowLine, variant]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    const col = new THREE.Color();
    trees.forEach((t, i) => {
      m.position.set(t.x, t.y, t.z);
      m.rotation.set(t.lean[0], t.rotY, t.lean[1]);
      m.scale.set(t.scale * t.girth, t.scale, t.scale * t.girth);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
      mesh.setColorAt(i, col.setScalar(t.shade));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [trees]);

  if (trees.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[geometry, undefined, trees.length]} castShadow receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.9} flatShading />
    </instancedMesh>
  );
}

/** Trees this close to the village centre are always drawn, so the village looks the same at every quality level. */
const CORE_RADIUS = 24;

/** Stable 0..1 value per position: the same trees are thinned on every load. */
function positionHash(x: number, z: number) {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * @param density share of outer-forest trees to draw (0..1). Lower graphics
 * quality thins only the forest edge, which cuts triangles without changing
 * the village itself.
 */
export function Forest({ density = 1 }: { density?: number }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);

  const trees = useMemo(() => {
    const obstacles: Obstacle[] = [
      ...centres.map((c) => ({ x: c.coordinates[0], z: c.coordinates[2], r: 4.6 })),
      ...shelters.map((s) => ({ x: s.coordinates[0], z: s.coordinates[2], r: 4.0 })),
      ...volunteers.map((v) => ({ x: v.coordinates[0], z: v.coordinates[2], r: 1.2 })),
      // Keep the turning bays across from the shelters clear.
      ...shelters.map((s) => {
        const bay = shelterTurningBay(s.coordinates, s.rotationY);
        return { x: bay.center[0], z: bay.center[1], r: TURN.bayHalfLength + 0.9 };
      }),
    ];
    const all = scatterTrees(obstacles);
    if (density >= 1) return all;
    return all.filter((t) => Math.hypot(t.x, t.z) < CORE_RADIUS || positionHash(t.x, t.z) < density);
  }, [centres, shelters, volunteers, density]);

  const batches = useMemo(
    () =>
      (["spruce", "fir", "pine"] as const).flatMap((kind) =>
        [0, 1].map((variant) => ({
          kind,
          variant,
          trees: trees.filter((t) => t.kind === kind && t.variant === variant),
        })),
      ),
    [trees],
  );

  return (
    <group>
      {/* Two silhouette variants per species; keyed by count so buffers re-allocate if it changes. */}
      {batches.map(({ kind, variant, trees: list }) => (
        <TreeBatch
          key={`${kind}-${variant}-${list.length}`}
          kind={kind}
          variant={variant}
          trees={list}
          snowLine={SNOW_LINE[kind]}
        />
      ))}
    </group>
  );
}
