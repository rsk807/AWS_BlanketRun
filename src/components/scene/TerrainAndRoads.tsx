"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import {
  LAMP_POSITIONS,
  ROUNDABOUT,
  POND,
  ROADS,
  directionToNearestRoad,
  distanceToRoadEdge,
  mulberry32,
  terrainHeight,
} from "./village-layout";
import { PALETTE } from "./architecture";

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
    const y = terrainHeight(x, z);
    pos.setY(i, y);

    // Wind-swept variation: soft low-frequency patches of slightly greyer snow.
    const patch =
      0.5 +
      0.5 * Math.sin(x * 0.21 + Math.cos(z * 0.17) * 1.3) * Math.cos(z * 0.19 - x * 0.05);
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

function Roads() {
  return (
    <group>
      {ROADS.map((seg, idx) => {
        const [ax, az] = seg.from;
        const [bx, bz] = seg.to;
        const len = Math.hypot(bx - ax, bz - az);
        const cx = (ax + bx) / 2;
        const cz = (az + bz) / 2;
        const rotY = Math.atan2(bx - ax, bz - az);
        const rutOffset = seg.width * 0.2;
        return (
          <group key={idx} position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
            {/* Slushy shoulder blending into the snow */}
            <mesh position={[0, 0.012, 0]} receiveShadow>
              <boxGeometry args={[seg.width + 0.9, 0.024, len + 0.9]} />
              <meshStandardMaterial color="#a9b6c6" roughness={0.95} />
            </mesh>
            {/* Ploughed road surface with a light dusting */}
            <mesh position={[0, 0.03, 0]} receiveShadow>
              <boxGeometry args={[seg.width, 0.03, len]} />
              <meshStandardMaterial color="#56616f" roughness={0.9} />
            </mesh>
            {/* Compacted wheel ruts */}
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * rutOffset, 0.047, 0]} receiveShadow>
                <boxGeometry args={[0.2, 0.004, len - 0.4]} />
                <meshStandardMaterial color="#454f5c" roughness={0.95} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}

/** Central roundabout: ring road around a stone island with the lantern monument. */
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

      {/* Lantern monument */}
      <group position={[0, 0.14, 0]}>
        <mesh position={[0, 0.18, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.8, 0.36, 0.8]} />
          <meshStandardMaterial color={PALETTE.stone} roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.38, 0]}>
          <boxGeometry args={[0.74, 0.05, 0.74]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
        </mesh>
        <mesh position={[0, 1.18, 0]} castShadow>
          <cylinderGeometry args={[0.06, 0.1, 1.55, 8]} />
          <meshStandardMaterial color="#1f2937" metalness={0.5} roughness={0.45} />
        </mesh>
        <mesh position={[0, 2.06, 0]}>
          <boxGeometry args={[0.28, 0.34, 0.28]} />
          <meshStandardMaterial
            color="#ffe2a8"
            emissive="#f5a524"
            emissiveIntensity={1.8}
            toneMapped={false}
          />
        </mesh>
        <mesh position={[0, 2.32, 0]} rotation={[0, Math.PI / 4, 0]} castShadow>
          <coneGeometry args={[0.28, 0.24, 4]} />
          <meshStandardMaterial color="#1f2937" roughness={0.7} />
        </mesh>
        <pointLight position={[0, 2.1, 0]} intensity={5} distance={8} decay={2} color="#ffb85c" />
      </group>

      {/* Benches around the monument, facing outwards */}
      {[0, 1, 2, 3].map((i) => {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        return (
          <group
            key={i}
            position={[Math.cos(a) * 1.3, 0.14, Math.sin(a) * 1.3]}
            rotation={[0, -a + Math.PI / 2, 0]}
          >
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
          emissiveIntensity={2}
          toneMapped={false}
        />
      </instancedMesh>
      <instancedMesh ref={poolRef} args={[undefined, undefined, n]} renderOrder={1}>
        <planeGeometry args={[3.2, 3.2]} />
        <meshBasicMaterial
          map={poolTexture}
          transparent
          opacity={0.32}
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
