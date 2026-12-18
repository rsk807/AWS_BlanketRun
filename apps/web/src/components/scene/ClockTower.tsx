import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";

import { useClockStore } from "@/lib/local-clock";

import { PALETTE } from "./architecture";
import { useLighting } from "./lighting-presets";

const STONE = "#77808d";
const STONE_LIGHT = "#8d96a3";
const STONE_DARK = "#4e5662";
const TRIM = "#2a2f38";
const FACE_Y = 4.45;
const FACE_R = 0.4;
const STAGE = 1.1; // clock stage width
const UP = new THREE.Vector3(0, 1, 0);

/** Angles (radians, clockwise from 12) of the hands for a given epoch ms. */
export function handAngles(ms: number) {
  const d = new Date(ms);
  const s = d.getSeconds();
  const m = d.getMinutes() + s / 60;
  const h = (d.getHours() % 12) + m / 60;
  return {
    hour: (h / 12) * Math.PI * 2,
    minute: (m / 60) * Math.PI * 2,
    second: (s / 60) * Math.PI * 2,
  };
}

/**
 * The village clock tower: the landmark at the centre of the roundabout.
 * Its four faces show the visitor's own local time from the shared clock
 * (no server, no simulated time). Hands are set imperatively each frame.
 */
export function ClockTower() {
  const lighting = useLighting();
  const hands = useRef<{ hour: THREE.Object3D[]; minute: THREE.Object3D[]; second: THREE.Object3D[] }>({
    hour: [],
    minute: [],
    second: [],
  });
  const markers = useRef<THREE.InstancedMesh>(null);

  useFrame(() => {
    const now = useClockStore.getState().now ?? Date.now();
    const a = handAngles(now);
    // Rotating about the face normal; negative Z rotation is clockwise from the front.
    for (const o of hands.current.hour) o.rotation.z = -a.hour;
    for (const o of hands.current.minute) o.rotation.z = -a.minute;
    for (const o of hands.current.second) o.rotation.z = -a.second;
  });

  // Twelve hour markers on each of the four faces, one instanced mesh.
  useLayoutEffect(() => {
    const mesh = markers.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    let i = 0;
    for (let side = 0; side < 4; side++) {
      const yaw = (side * Math.PI) / 2;
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2;
        // Point on the dial in face space, then turned to this side of the tower.
        const local = new THREE.Vector3(Math.sin(ang) * FACE_R * 0.8, Math.cos(ang) * FACE_R * 0.8, STAGE / 2 + 0.03);
        local.applyAxisAngle(UP, yaw);
        m.position.set(local.x, FACE_Y + local.y, local.z);
        // Euler XYZ applies Z first: orient the tick radially, then face the side.
        m.rotation.set(0, yaw, -ang);
        const major = k % 3 === 0;
        m.scale.set(major ? 1.6 : 1, major ? 1.5 : 1, 1);
        m.updateMatrix();
        mesh.setMatrixAt(i++, m.matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, []);

  const faceGlow = Math.max(0.55, lighting.windowGlow) * 1.1;
  const register = (kind: "hour" | "minute" | "second", side: number) => (o: THREE.Object3D | null) => {
    if (o) hands.current[kind][side] = o;
  };

  return (
    <group position={[0, 0.14, 0]}>
      {/* Stepped plinth with snow on each tread */}
      <mesh position={[0, 0.14, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.5, 0.28, 1.5]} />
        <meshStandardMaterial color={STONE_DARK} roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <boxGeometry args={[1.44, 0.04, 1.44]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.2, 0.28, 1.2]} />
        <meshStandardMaterial color={STONE} roughness={0.93} />
      </mesh>

      {/* Shaft with quoined corners and cornice bands */}
      <mesh position={[0, 2.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.9, 3.15, 0.9]} />
        <meshStandardMaterial color={STONE} roughness={0.92} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.455, 2.15, sz * 0.455]} castShadow>
            <boxGeometry args={[0.1, 3.15, 0.1]} />
            <meshStandardMaterial color={STONE_LIGHT} roughness={0.9} />
          </mesh>
        )),
      )}
      {[1.25, 2.55].map((y) => (
        <mesh key={y} position={[0, y, 0]} castShadow>
          <boxGeometry args={[1.0, 0.08, 1.0]} />
          <meshStandardMaterial color={STONE_LIGHT} roughness={0.9} />
        </mesh>
      ))}
      {/* Narrow lit window slits on the shaft */}
      {[0, 1, 2, 3].map((side) => (
        <group key={side} rotation={[0, (side * Math.PI) / 2, 0]}>
          <mesh position={[0, 1.9, 0.452]}>
            <planeGeometry args={[0.14, 0.42]} />
            <meshStandardMaterial
              color="#ffd58a"
              emissive="#f3a43b"
              emissiveIntensity={1.1 * lighting.windowGlow}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}

      {/* Clock stage */}
      <mesh position={[0, 3.72, 0]} castShadow>
        <boxGeometry args={[1.08, 0.1, 1.08]} />
        <meshStandardMaterial color={TRIM} roughness={0.7} />
      </mesh>
      <mesh position={[0, FACE_Y, 0]} castShadow receiveShadow>
        <boxGeometry args={[STAGE, 1.35, STAGE]} />
        <meshStandardMaterial color={STONE_LIGHT} roughness={0.9} />
      </mesh>

      {[0, 1, 2, 3].map((side) => (
        <group key={side} rotation={[0, (side * Math.PI) / 2, 0]}>
          {/* Lit face, dark bezel */}
          <mesh position={[0, FACE_Y, STAGE / 2 + 0.006]}>
            <circleGeometry args={[FACE_R, 40]} />
            <meshStandardMaterial
              color="#fff1d6"
              emissive="#ffcf86"
              emissiveIntensity={faceGlow}
              roughness={0.5}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, FACE_Y, STAGE / 2 + 0.012]}>
            <torusGeometry args={[FACE_R + 0.015, 0.03, 8, 40]} />
            <meshStandardMaterial color={TRIM} metalness={0.4} roughness={0.5} />
          </mesh>
          {/* Hands pivot at the face centre */}
          <group position={[0, FACE_Y, STAGE / 2 + 0.045]}>
            <group ref={register("hour", side)}>
              <mesh position={[0, 0.11, 0]}>
                <boxGeometry args={[0.05, 0.24, 0.012]} />
                <meshStandardMaterial color="#1b1f27" />
              </mesh>
            </group>
            <group ref={register("minute", side)}>
              <mesh position={[0, 0.16, 0.008]}>
                <boxGeometry args={[0.032, 0.34, 0.01]} />
                <meshStandardMaterial color="#1b1f27" />
              </mesh>
            </group>
            <group ref={register("second", side)}>
              <mesh position={[0, 0.13, 0.016]}>
                <boxGeometry args={[0.012, 0.36, 0.006]} />
                <meshStandardMaterial color="#b45309" />
              </mesh>
            </group>
            <mesh position={[0, 0, 0.022]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.03, 0.03, 0.02, 12]} />
              <meshStandardMaterial color="#1b1f27" />
            </mesh>
          </group>
        </group>
      ))}
      <instancedMesh ref={markers} args={[undefined, undefined, 48]}>
        <boxGeometry args={[0.022, 0.06, 0.012]} />
        <meshStandardMaterial color="#2a2f38" />
      </instancedMesh>

      {/* Cornice, open belfry and pillars */}
      <mesh position={[0, 5.17, 0]} castShadow>
        <boxGeometry args={[1.2, 0.1, 1.2]} />
        <meshStandardMaterial color={TRIM} roughness={0.7} />
      </mesh>
      <mesh position={[0, 5.25, 0]}>
        <boxGeometry args={[1.16, 0.04, 1.16]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`p${sx}${sz}`} position={[sx * 0.4, 5.6, sz * 0.4]} castShadow>
            <boxGeometry args={[0.16, 0.66, 0.16]} />
            <meshStandardMaterial color={STONE} roughness={0.9} />
          </mesh>
        )),
      )}
      <mesh position={[0, 5.55, 0]}>
        <boxGeometry args={[0.5, 0.5, 0.5]} />
        <meshStandardMaterial color="#3a2a1d" roughness={0.6} metalness={0.3} />
      </mesh>
      <mesh position={[0, 5.96, 0]} castShadow>
        <boxGeometry args={[1.06, 0.08, 1.06]} />
        <meshStandardMaterial color={TRIM} roughness={0.7} />
      </mesh>

      {/* Snow-covered pyramid roof, slate showing at the eaves, finial */}
      <mesh position={[0, 6.55, 0]} rotation={[0, Math.PI / 4, 0]} castShadow>
        <coneGeometry args={[0.86, 1.1, 4]} />
        <meshStandardMaterial color="#39414d" roughness={0.8} flatShading />
      </mesh>
      <mesh position={[0, 6.62, 0]} rotation={[0, Math.PI / 4, 0]} castShadow receiveShadow>
        <coneGeometry args={[0.8, 1.06, 4]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} flatShading />
      </mesh>
      <mesh position={[0, 7.3, 0]}>
        <cylinderGeometry args={[0.015, 0.03, 0.5, 6]} />
        <meshStandardMaterial color="#8a7a52" metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[0, 7.56, 0]}>
        <sphereGeometry args={[0.045, 10, 8]} />
        <meshStandardMaterial color="#c9a227" metalness={0.7} roughness={0.3} />
      </mesh>

      <pointLight
        position={[0, FACE_Y, 0]}
        intensity={4 * lighting.pointLight}
        distance={7}
        decay={2}
        color="#ffcf86"
      />
    </group>
  );
}
