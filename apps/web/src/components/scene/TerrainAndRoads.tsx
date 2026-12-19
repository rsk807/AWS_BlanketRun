import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { buildingAccessPoint } from "@/simulation/road-graph";
import { bayOutlineWorld, onTurningBay, shelterTurningBay, type TurningBay } from "@/simulation/turning-bay";
import { useVillageStore } from "@/store/village-store";

import { PALETTE } from "./architecture";
import { ClockTower } from "./ClockTower";
import { useLighting } from "./lighting-presets";
import {
  LAMP_POSITIONS,
  ROUNDABOUT,
  POND,
  ROADS,
  directionToNearestRoad,
  distanceToRoadEdge,
  distanceToSegment,
  mulberry32,
  terrainHeight,
} from "./village-layout";

const TERRAIN_SIZE = 130;
const TERRAIN_SEGMENTS = 110;

function buildTerrainGeometry() {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const fresh = new THREE.Color("#eef4fb");
  const packed = new THREE.Color("#c9d5e3");
  const drift = new THREE.Color("#dfe8f3");
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // Gentle wind-blown drifts on open snow; roads stay level.
    const roadGap = distanceToRoadEdge(x, z);
    const relief =
      roadGap > 1.6
        ? (Math.sin(x * 0.9 + z * 0.35) * Math.cos(z * 0.8 - x * 0.2) * 0.5 + 0.5) *
          0.07 *
          Math.min(1, (roadGap - 1.6) / 2)
        : 0;
    const y = terrainHeight(x, z) + relief;
    pos.setY(i, y);

    // Wind-swept variation: soft low-frequency patches of slightly greyer snow.
    const patch = 0.5 + 0.5 * Math.sin(x * 0.21 + Math.cos(z * 0.17) * 1.3) * Math.cos(z * 0.19 - x * 0.05);
    c.copy(fresh).lerp(drift, patch * 0.55);

    // Trampled, greyer snow close to the roads.
    const roadDist = distanceToRoadEdge(x, z);
    if (roadDist < 3) c.lerp(packed, (1 - Math.max(0, roadDist) / 3) * 0.55);

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

interface MountainSpec {
  x: number;
  z: number;
  radius: number;
  height: number;
  rot: number;
}

function buildMountainRing(): MountainSpec[] {
  const rand = mulberry32(911);
  const peaks: MountainSpec[] = [];
  const count = 18;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.25;
    const dist = 62 + rand() * 18;
    peaks.push({
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      radius: 11 + rand() * 9,
      height: 12 + rand() * 14,
      rot: rand() * Math.PI,
    });
  }
  return peaks;
}

function DistantRidges() {
  const peaks = useMemo(buildMountainRing, []);
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const capRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const m = new THREE.Object3D();
    peaks.forEach((p, i) => {
      m.position.set(p.x, p.height / 2 - 0.5, p.z);
      m.rotation.set(0, p.rot, 0);
      m.scale.set(p.radius, p.height, p.radius);
      m.updateMatrix();
      bodyRef.current?.setMatrixAt(i, m.matrix);
      // Snow cap: the top 38% of the cone, very slightly inflated.
      m.position.set(p.x, p.height - (p.height * 0.38) / 2 - 0.45, p.z);
      m.scale.set(p.radius * 0.39, p.height * 0.38, p.radius * 0.39);
      m.updateMatrix();
      capRef.current?.setMatrixAt(i, m.matrix);
    });
    if (bodyRef.current) bodyRef.current.instanceMatrix.needsUpdate = true;
    if (capRef.current) capRef.current.instanceMatrix.needsUpdate = true;
  }, [peaks]);

  return (
    <group>
      <instancedMesh ref={bodyRef} args={[undefined, undefined, peaks.length]}>
        <coneGeometry args={[1, 1, 6]} />
        <meshStandardMaterial color="#5a6d88" roughness={1} flatShading />
      </instancedMesh>
      <instancedMesh ref={capRef} args={[undefined, undefined, peaks.length]}>
        <coneGeometry args={[1.02, 1, 6]} />
        <meshStandardMaterial color="#dfe9f5" roughness={1} flatShading />
      </instancedMesh>
    </group>
  );
}

/** Packed-snow road surface: slushy edges, compacted wheel tracks, fresh specks. */
function createRoadTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#66717f";
    ctx.fillRect(0, 0, w, h);
    // Slush creeping in from both edges
    const edge = ctx.createLinearGradient(0, 0, w, 0);
    edge.addColorStop(0, "rgba(214,226,238,0.95)");
    edge.addColorStop(0.12, "rgba(190,204,220,0.35)");
    edge.addColorStop(0.2, "rgba(190,204,220,0)");
    edge.addColorStop(0.8, "rgba(190,204,220,0)");
    edge.addColorStop(0.88, "rgba(190,204,220,0.35)");
    edge.addColorStop(1, "rgba(214,226,238,0.95)");
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
    // Lighter packed snow on the crown between the tracks
    ctx.fillStyle = "rgba(200,212,226,0.22)";
    ctx.fillRect(w * 0.42, 0, w * 0.16, h);
    // Darker compacted wheel tracks, two per lane
    for (const x of [0.22, 0.34, 0.66, 0.78]) {
      const track = ctx.createLinearGradient(w * x - 6, 0, w * x + 6, 0);
      track.addColorStop(0, "rgba(52,61,74,0)");
      track.addColorStop(0.5, "rgba(52,61,74,0.45)");
      track.addColorStop(1, "rgba(52,61,74,0)");
      ctx.fillStyle = track;
      ctx.fillRect(w * x - 6, 0, 12, h);
    }
    // Deterministic snow specks
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 420; i++) {
      // Specks thin out towards the wheel tracks, where traffic packs the snow.
      const x = rand() * w;
      ctx.fillStyle = `rgba(232,240,248,${0.12 + rand() * 0.28})`;
      ctx.fillRect(x, rand() * h, 1 + rand(), 1 + rand() * 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const BANK_STEP = 0.7;

/**
 * Ploughed snow banks along both sides of every road. They stop at junctions,
 * around the roundabout and in front of each building entrance.
 */
function buildBankPieces(accessPoints: [number, number][], bays: TurningBay[]) {
  const pieces: { x: number; z: number; rot: number; sx: number; sy: number; sz: number }[] = [];
  let n = 0;
  ROADS.forEach((seg, i) => {
    const [ax, az] = seg.from;
    const [bx, bz] = seg.to;
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const rot = Math.atan2(dx, dz);

    for (let d = BANK_STEP / 2; d < len; d += BANK_STEP) {
      const cx = ax + dx * d;
      const cz = az + dz * d;
      // Gap wherever another road meets this one.
      const nearJunction = ROADS.some(
        (other, j) => j !== i && distanceToSegment(cx, cz, other) < other.width / 2 + 1.3,
      );
      if (nearJunction) continue;
      if (Math.hypot(cx, cz) < ROUNDABOUT.outer + 1.6) continue;
      if (accessPoints.some(([px, pz]) => Math.hypot(cx - px, cz - pz) < 2.4)) continue;

      for (const side of [-1, 1]) {
        const r = Math.abs(Math.sin((n += 1) * 12.9898) * 43758.5453) % 1;
        const r2 = Math.abs(Math.sin(n * 78.233) * 12345.6789) % 1;
        // Long, heavily overlapping pieces blend into one continuous berm.
        const off = seg.width / 2 + 0.44 + (r2 - 0.5) * 0.08;
        // The berm opens where a turning bay meets the road.
        if (bays.some((bay) => onTurningBay(bay, cx + -dz * off * side, cz + dx * off * side, 1.0))) continue;
        pieces.push({
          x: cx + -dz * off * side,
          z: cz + dx * off * side,
          rot: rot + (r - 0.5) * 0.08,
          sx: 0.6 + r2 * 0.14,
          sy: 0.13 + r * 0.06,
          sz: BANK_STEP * (2.4 + r * 0.6),
        });
      }
    }
  });
  return pieces;
}

/** World (x, z) outline as a flat shape: the mesh is rotated flat, so world z maps to -y. */
function toShape(pts: [number, number][]) {
  return new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
}

/** Flat paving shapes for the turning bays (and a slightly larger slush rim), disposed on change. */
function useBayGeometries(bays: TurningBay[]) {
  const shapes = useMemo(
    () =>
      bays.map((bay) => {
        const outline = bayOutlineWorld(bay);
        const c = bay.center;
        const grow = (k: number) =>
          outline.map(([x, z]): [number, number] => [c[0] + (x - c[0]) * k, c[1] + (z - c[1]) * k]);
        return {
          surface: new THREE.ShapeGeometry(toShape(outline)),
          rim: new THREE.ShapeGeometry(toShape(grow(1.12))),
        };
      }),
    [bays],
  );
  useEffect(
    () => () =>
      shapes.forEach((s) => {
        s.surface.dispose();
        s.rim.dispose();
      }),
    [shapes],
  );
  return shapes;
}

function Roads() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const bankRef = useRef<THREE.InstancedMesh>(null);
  const baseTexture = useMemo(createRoadTexture, []);

  const segments = useMemo(
    () =>
      ROADS.map((seg) => {
        const [ax, az] = seg.from;
        const [bx, bz] = seg.to;
        const len = Math.hypot(bx - ax, bz - az);
        const texture = baseTexture.clone();
        texture.repeat.set(1, len / 5);
        texture.needsUpdate = true;
        return {
          seg,
          len,
          texture,
          center: [(ax + bx) / 2, (az + bz) / 2] as [number, number],
          rotY: Math.atan2(bx - ax, bz - az),
        };
      }),
    [baseTexture],
  );
  useEffect(
    () => () => {
      segments.forEach((s) => s.texture.dispose());
      baseTexture.dispose();
    },
    [segments, baseTexture],
  );

  const bays = useMemo(() => shelters.map((s) => shelterTurningBay(s.coordinates, s.rotationY)), [shelters]);
  const bayShapes = useBayGeometries(bays);

  const banks = useMemo(
    () =>
      buildBankPieces(
        [
          ...centres.map((c) => buildingAccessPoint(c.coordinates, c.rotationY)),
          ...shelters.map((s) => buildingAccessPoint(s.coordinates, s.rotationY)),
        ],
        bays,
      ),
    [centres, shelters, bays],
  );

  useLayoutEffect(() => {
    const mesh = bankRef.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    banks.forEach((b, i) => {
      m.position.set(b.x, 0.02, b.z);
      m.rotation.set(0, b.rot, 0);
      m.scale.set(b.sx, b.sy, b.sz);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [banks]);

  return (
    <group>
      {segments.map(({ seg, len, texture, center, rotY }, idx) => (
        <group key={idx} position={[center[0], 0, center[1]]} rotation={[0, rotY, 0]}>
          {/* Slushy shoulder blending into the snow */}
          <mesh position={[0, 0.012, 0]} receiveShadow>
            <boxGeometry args={[seg.width + 0.9, 0.024, len + 0.9]} />
            <meshStandardMaterial color="#c3cfdc" roughness={0.95} />
          </mesh>
          {/* Ploughed, packed-snow road surface. A tiny per-segment lift stops
              overlapping segments at junctions from z-fighting. */}
          <mesh position={[0, 0.03 + idx * 0.0015, 0]} receiveShadow>
            <boxGeometry args={[seg.width, 0.03, len]} />
            <meshStandardMaterial map={texture} roughness={0.85} />
          </mesh>
        </group>
      ))}
      {/* Turning bays across from each shelter: paving with a slushy rim */}
      {bayShapes.map(({ rim, surface }, i) => (
        <group key={i}>
          <mesh geometry={rim} position={[0, 0.026, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <meshStandardMaterial color="#c3cfdc" roughness={0.95} />
          </mesh>
          <mesh geometry={surface} position={[0, 0.043, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <meshStandardMaterial color="#8a95a3" roughness={0.9} />
          </mesh>
        </group>
      ))}
      <instancedMesh
        ref={bankRef}
        args={[undefined, undefined, banks.length]}
        key={banks.length}
        castShadow
        receiveShadow
      >
        <sphereGeometry args={[0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </instancedMesh>
    </group>
  );
}

/** Central roundabout: ring road around a stone island with the clock tower. */
function Roundabout() {
  return (
    <group>
      {/* Slushy outer shoulder and ring road */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.026, 0]} receiveShadow>
        <ringGeometry args={[ROUNDABOUT.outer, ROUNDABOUT.outer + 0.45, 48]} />
        <meshStandardMaterial color="#a9b6c6" roughness={0.95} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.052, 0]} receiveShadow>
        <ringGeometry args={[ROUNDABOUT.island - 0.05, ROUNDABOUT.outer, 48]} />
        <meshStandardMaterial color="#56616f" roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.056, 0]}>
        <ringGeometry args={[ROUNDABOUT.lane - 0.1, ROUNDABOUT.lane + 0.1, 48]} />
        <meshStandardMaterial color="#454f5c" roughness={0.95} />
      </mesh>

      {/* Island: kerb, stone paving, snow lawn */}
      <mesh position={[0, 0.07, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[ROUNDABOUT.island, ROUNDABOUT.island + 0.05, 0.14, 40]} />
        <meshStandardMaterial color="#7b8595" roughness={0.88} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.142, 0]} receiveShadow>
        <circleGeometry args={[ROUNDABOUT.island - 0.28, 40]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 8]} position={[0, 0.146, 0]} receiveShadow>
        <circleGeometry args={[0.95, 8]} />
        <meshStandardMaterial color="#6a7484" roughness={0.9} />
      </mesh>

      {/* The village clock tower: local time, centre of the roundabout */}
      <ClockTower />

      {/* Benches around the clock tower, facing outwards */}
      {[0, 1, 2, 3].map((i) => {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        return (
          <group key={i} position={[Math.cos(a) * 1.58, 0.14, Math.sin(a) * 1.58]} rotation={[0, -a + Math.PI / 2, 0]}>
            <mesh position={[0, 0.2, 0]} castShadow>
              <boxGeometry args={[0.8, 0.07, 0.28]} />
              <meshStandardMaterial color="#6b4a30" roughness={0.88} />
            </mesh>
            <mesh position={[0, 0.24, 0]}>
              <boxGeometry args={[0.76, 0.02, 0.24]} />
              <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
            </mesh>
            {[-0.32, 0.32].map((lx) => (
              <mesh key={lx} position={[lx, 0.09, 0]}>
                <boxGeometry args={[0.06, 0.18, 0.22]} />
                <meshStandardMaterial color="#1f2937" roughness={0.6} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}

/** Streetlamps rendered as instances, with a soft additive light pool each. */
function StreetLamps() {
  const lighting = useLighting();
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const armRef = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);
  const poolRef = useRef<THREE.InstancedMesh>(null);

  const poolTexture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, "rgba(255,200,120,0.9)");
      g.addColorStop(0.5, "rgba(255,180,90,0.3)");
      g.addColorStop(1, "rgba(255,170,80,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
  useEffect(() => () => poolTexture.dispose(), [poolTexture]);

  useLayoutEffect(() => {
    const m = new THREE.Object3D();
    LAMP_POSITIONS.forEach(([x, z], i) => {
      // Arm and head reach towards the nearest road.
      const toward = directionToNearestRoad(x, z);
      const yaw = Math.atan2(toward[0], toward[1]);

      m.rotation.set(0, 0, 0);
      m.scale.set(1, 1, 1);
      m.position.set(x, 1.0, z);
      m.updateMatrix();
      poleRef.current?.setMatrixAt(i, m.matrix);

      m.rotation.set(0, yaw, 0);
      m.position.set(x + toward[0] * 0.22, 1.98, z + toward[1] * 0.22);
      m.updateMatrix();
      armRef.current?.setMatrixAt(i, m.matrix);

      m.position.set(x + toward[0] * 0.42, 1.9, z + toward[1] * 0.42);
      m.updateMatrix();
      headRef.current?.setMatrixAt(i, m.matrix);

      m.rotation.set(-Math.PI / 2, 0, 0);
      m.position.set(x + toward[0] * 0.42, 0.06, z + toward[1] * 0.42);
      m.updateMatrix();
      poolRef.current?.setMatrixAt(i, m.matrix);
    });
    [poleRef, armRef, headRef, poolRef].forEach((r) => {
      if (r.current) r.current.instanceMatrix.needsUpdate = true;
    });
  }, []);

  const n = LAMP_POSITIONS.length;
  return (
    <group>
      <instancedMesh ref={poleRef} args={[undefined, undefined, n]} castShadow>
        <cylinderGeometry args={[0.035, 0.055, 2.0, 6]} />
        <meshStandardMaterial color="#1f2937" metalness={0.5} roughness={0.45} />
      </instancedMesh>
      <instancedMesh ref={armRef} args={[undefined, undefined, n]}>
        <boxGeometry args={[0.04, 0.04, 0.46]} />
        <meshStandardMaterial color="#1f2937" metalness={0.5} roughness={0.45} />
      </instancedMesh>
      <instancedMesh ref={headRef} args={[undefined, undefined, n]}>
        <boxGeometry args={[0.16, 0.1, 0.22]} />
        <meshStandardMaterial
          color="#ffe2a8"
          emissive="#f5a524"
          emissiveIntensity={2 * lighting.lampGlow}
          toneMapped={false}
        />
      </instancedMesh>
      <instancedMesh ref={poolRef} args={[undefined, undefined, n]} renderOrder={1}>
        <planeGeometry args={[3.2, 3.2]} />
        <meshBasicMaterial
          map={poolTexture}
          transparent
          opacity={lighting.poolOpacity}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </instancedMesh>
    </group>
  );
}

function FrozenPond() {
  return (
    <group position={[POND.x, 0, POND.z]} rotation={[0, 0.35, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} scale={[POND.rx, POND.rz, 1]}>
        <circleGeometry args={[1.12, 40]} />
        <meshStandardMaterial color="#d3deea" roughness={0.95} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]} scale={[POND.rx, POND.rz, 1]}>
        <circleGeometry args={[1, 40]} />
        <meshStandardMaterial color="#9db8d3" roughness={0.18} metalness={0.15} />
      </mesh>
    </group>
  );
}

function Fences() {
  // Split-rail fence along the north edge of the valley floor.
  const posts = [-13.5, -11.7, -5.4, -3.6, 3.6, 5.4, 7.2];
  return (
    <group>
      {posts.map((fx) => (
        <group key={fx} position={[fx, 0, -16.2]}>
          <mesh position={[0, 0.28, 0]} castShadow>
            <boxGeometry args={[0.09, 0.56, 0.09]} />
            <meshStandardMaterial color="#4a3525" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.57, 0]}>
            <boxGeometry args={[0.11, 0.04, 0.11]} />
            <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
          </mesh>
          {[0.38, 0.2].map((ry) => (
            <mesh key={ry} position={[0.9, ry, 0]} castShadow>
              <boxGeometry args={[1.8, 0.05, 0.05]} />
              <meshStandardMaterial color="#5b412e" roughness={0.9} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

const BOULDERS: { x: number; z: number; s: [number, number, number]; rot: number }[] = [
  { x: -16.8, z: -11.5, s: [0.95, 0.55, 0.75], rot: 0.5 },
  { x: 17.2, z: -12.2, s: [1.1, 0.65, 0.9], rot: 1.4 },
  { x: -11.6, z: 14.6, s: [0.8, 0.5, 0.7], rot: 2.1 },
  { x: 16.4, z: 11.4, s: [0.9, 0.52, 0.8], rot: 0.9 },
  { x: -17.5, z: 3.5, s: [0.7, 0.42, 0.6], rot: 2.6 },
];

function Boulders() {
  return (
    <group>
      {BOULDERS.map((b, idx) => (
        <group key={idx} position={[b.x, terrainHeight(b.x, b.z) + 0.15, b.z]} rotation={[0, b.rot, 0]}>
          <mesh scale={b.s} castShadow receiveShadow>
            <dodecahedronGeometry args={[0.6, 0]} />
            <meshStandardMaterial color="#5d6675" roughness={0.95} flatShading />
          </mesh>
          <mesh position={[0, b.s[1] * 0.34, 0]} scale={[b.s[0] * 0.78, b.s[1] * 0.3, b.s[2] * 0.78]}>
            <dodecahedronGeometry args={[0.56, 0]} />
            <meshStandardMaterial color={PALETTE.snow} roughness={0.93} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function TerrainAndRoads() {
  const terrainGeometry = useMemo(buildTerrainGeometry, []);
  useEffect(() => () => terrainGeometry.dispose(), [terrainGeometry]);

  return (
    <group>
      <mesh geometry={terrainGeometry} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.96} metalness={0} />
      </mesh>
      <DistantRidges />
      <Roads />
      <Roundabout />
      <FrozenPond />
      <StreetLamps />
      <Fences />
      <Boulders />
    </group>
  );
}
