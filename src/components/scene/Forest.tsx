"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { useVillageStore } from "@/store/village-store";
import {
  PLAZA_RADIUS,
  POND,
  distanceToRoadEdge,
  mulberry32,
  terrainHeight,
} from "./village-layout";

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

const NEEDLE = new THREE.Color("#1f4a41");
const NEEDLE_DEEP = new THREE.Color("#163a34");
const SNOW = new THREE.Color("#eef4fb");
const BARK = new THREE.Color("#4a3426");

/** One merged, vertex-coloured geometry per tree type (trunk + tiers + snow tips). */
function buildTreeGeometry(kind: TreeKind, snowLine: number) {
  const spec = TREE_TIERS[kind];
  const parts: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();

  const paint = (geo: THREE.BufferGeometry, colorAt: (localY: number) => THREE.Color) => {
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const col = colorAt(pos.getY(i));
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  };

  const [rTop, rBottom, trunkH] = spec.trunk;
  const trunk = new THREE.CylinderGeometry(rTop, rBottom, trunkH, 6);
  paint(trunk, () => BARK);
  trunk.translate(0, trunkH / 2, 0);
  parts.push(trunk);

  spec.tiers.forEach((tier, idx) => {
    const cone = new THREE.ConeGeometry(tier.radius, tier.height, 8, 3);
    paint(cone, (localY) => {
      const t = (localY + tier.height / 2) / tier.height; // 0 at rim, 1 at tip
      if (t >= snowLine) return SNOW;
      return c.copy(NEEDLE_DEEP).lerp(NEEDLE, Math.min(1, t * 1.4 + idx * 0.1));
    });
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
      const kind: TreeKind = d > 24 ? (kindRoll < 0.6 ? "spruce" : "fir") : kindRoll < 0.4 ? "spruce" : kindRoll < 0.72 ? "fir" : "pine";
      const scale = (0.72 + rand() * 0.55) * (d > 24 ? 1.25 : 1);

      trees.push({
        kind,
        x,
        z,
        y: terrainHeight(x, z) - 0.05,
        scale,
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
  trees,
  snowLine,
}: {
  kind: TreeKind;
  trees: TreeInstance[];
  snowLine: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => buildTreeGeometry(kind, snowLine), [kind, snowLine]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    const col = new THREE.Color();
    trees.forEach((t, i) => {
      m.position.set(t.x, t.y, t.z);
      m.rotation.set(t.lean[0], t.rotY, t.lean[1]);
      m.scale.setScalar(t.scale);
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
    <instancedMesh
      ref={ref}
      args={[geometry, undefined, trees.length]}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial vertexColors roughness={0.9} flatShading />
    </instancedMesh>
  );
}

export function Forest() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);

  const trees = useMemo(() => {
    const obstacles: Obstacle[] = [
      ...centres.map((c) => ({ x: c.coordinates[0], z: c.coordinates[2], r: 4.6 })),
      ...shelters.map((s) => ({ x: s.coordinates[0], z: s.coordinates[2], r: 4.0 })),
      ...volunteers.map((v) => ({ x: v.coordinates[0], z: v.coordinates[2], r: 1.2 })),
    ];
    return scatterTrees(obstacles);
  }, [centres, shelters, volunteers]);

  const byKind = useMemo(
    () => ({
      spruce: trees.filter((t) => t.kind === "spruce"),
      fir: trees.filter((t) => t.kind === "fir"),
      pine: trees.filter((t) => t.kind === "pine"),
    }),
    [trees]
  );

  return (
    <group>
      {/* Keyed by count so the instanced buffer is re-allocated if it changes. */}
      <TreeBatch key={`spruce-${byKind.spruce.length}`} kind="spruce" trees={byKind.spruce} snowLine={0.7} />
      <TreeBatch key={`fir-${byKind.fir.length}`} kind="fir" trees={byKind.fir} snowLine={0.66} />
      <TreeBatch key={`pine-${byKind.pine.length}`} kind="pine" trees={byKind.pine} snowLine={0.5} />
    </group>
  );
}
