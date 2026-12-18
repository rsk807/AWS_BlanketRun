import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { findVehicle } from "@/simulation/registry";

import { GroundRing, PALETTE } from "./architecture";
import { useLighting } from "./lighting-presets";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";

import type { Delivery } from "@/types/domain";

const LABEL_HEIGHT = 1.75;
const WHEELS: [number, number, number][] = [
  [-0.45, 0.17, 0.58],
  [0.45, 0.17, 0.58],
  [-0.45, 0.17, -0.58],
  [0.45, 0.17, -0.58],
];

function useHeadlightTexture() {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // Soft forward-facing pool, brightest close to the bumper.
      const g = ctx.createRadialGradient(32, 8, 0, 32, 40, 72);
      g.addColorStop(0, "rgba(255,236,200,0.95)");
      g.addColorStop(0.45, "rgba(255,224,170,0.35)");
      g.addColorStop(1, "rgba(255,220,160,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 128);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

/**
 * Van for one delivery run. Its pose comes from the traffic simulation; this
 * component only renders it.
 */
export function DeliveryVehicle({ delivery }: { delivery: Delivery }) {
  const groupRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<(THREE.Group | null)[]>([]);
  const tailRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const { isSelected, isHovered, handlers } = useEntityInteraction("delivery", delivery.id);
  const lighting = useLighting();
  const headlightTexture = useHeadlightTexture();
  const labelAnchorRef = useLabelAnchor(`delivery:${delivery.id}`, [0, LABEL_HEIGHT, 0]);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) return;
    const v = findVehicle(delivery.id);
    group.visible = !!v;
    if (!v) return;
    group.position.set(v.x, 0, v.z);
    group.rotation.y = v.yaw;
    labelAnchorRef.current.set(v.x, LABEL_HEIGHT, v.z);
    for (const wheel of wheelRefs.current) {
      if (wheel) wheel.rotation.x = v.wheelAngle;
    }
    for (const tail of tailRefs.current) {
      if (tail) tail.emissiveIntensity = v.braking ? 2.6 : 0.9;
    }
  });

  return (
    <group ref={groupRef} visible={false} {...handlers}>
      {/* Soft contact shadow keeps the van grounded on bright snow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.055, 0]} renderOrder={1}>
        <planeGeometry args={[1.2, 2.25]} />
        <meshBasicMaterial color="#0b1220" transparent opacity={0.25} depthWrite={false} />
      </mesh>

      {/* Chassis and front bumper */}
      <mesh position={[0, 0.28, 0]} castShadow>
        <boxGeometry args={[0.9, 0.16, 1.98]} />
        <meshStandardMaterial color="#121923" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.3, 1.0]} castShadow>
        <boxGeometry args={[0.92, 0.14, 0.06]} />
        <meshStandardMaterial color="#1f2937" roughness={0.6} metalness={0.3} />
      </mesh>

      {/* Insulated cargo box with snow on the roof */}
      <mesh position={[0, 0.76, -0.26]} castShadow receiveShadow>
        <boxGeometry args={[0.9, 0.78, 1.34]} />
        <meshStandardMaterial color="#edf1f5" roughness={0.45} metalness={0.05} />
      </mesh>
      <mesh position={[0, 1.165, -0.26]} castShadow>
        <boxGeometry args={[0.84, 0.035, 1.28]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </mesh>
      {/* Amber fleet stripe and rear door seam */}
      <mesh position={[0, 0.58, -0.26]}>
        <boxGeometry args={[0.912, 0.08, 1.35]} />
        <meshStandardMaterial color="#d48a22" roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.76, -0.935]}>
        <boxGeometry args={[0.012, 0.66, 0.01]} />
        <meshStandardMaterial color="#9aa4b1" />
      </mesh>

      {/* Cab: body, sloped bonnet, raked windscreen, side windows */}
      <mesh position={[0, 0.62, 0.6]} castShadow>
        <boxGeometry args={[0.88, 0.52, 0.5]} />
        <meshStandardMaterial color="#29405f" roughness={0.4} metalness={0.25} />
      </mesh>
      <mesh position={[0, 0.44, 0.92]} rotation={[0.25, 0, 0]} castShadow>
        <boxGeometry args={[0.86, 0.2, 0.26]} />
        <meshStandardMaterial color="#29405f" roughness={0.4} metalness={0.25} />
      </mesh>
      <mesh position={[0, 0.74, 0.86]} rotation={[-0.42, 0, 0]}>
        <boxGeometry args={[0.78, 0.32, 0.03]} />
        <meshStandardMaterial color="#0b1726" metalness={0.6} roughness={0.12} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.442, 0.74, 0.6]}>
          <boxGeometry args={[0.01, 0.2, 0.34]} />
          <meshStandardMaterial color="#0b1726" metalness={0.6} roughness={0.12} />
        </mesh>
      ))}

      {/* Headlights and the soft pool they throw on the road */}
      {[-0.3, 0.3].map((x) => (
        <mesh key={`h${x}`} position={[x, 0.44, 1.04]}>
          <boxGeometry args={[0.15, 0.07, 0.02]} />
          <meshStandardMaterial
            color="#fff6e0"
            emissive="#ffe0a3"
            emissiveIntensity={2.2 * lighting.lampGlow}
            toneMapped={false}
          />
        </mesh>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 2.0]} renderOrder={2}>
        <planeGeometry args={[1.5, 2.2]} />
        <meshBasicMaterial
          map={headlightTexture}
          transparent
          opacity={lighting.poolOpacity * 0.9}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Tail lights brighten while braking */}
      {[-0.32, 0.32].map((x, i) => (
        <mesh key={`t${x}`} position={[x, 0.5, -0.94]}>
          <boxGeometry args={[0.12, 0.08, 0.02]} />
          <meshStandardMaterial
            ref={(m) => {
              tailRefs.current[i] = m;
            }}
            color="#b91c1c"
            emissive="#ef4444"
            emissiveIntensity={0.9}
            toneMapped={false}
          />
        </mesh>
      ))}

      {/* Wheels roll with the distance travelled */}
      {WHEELS.map(([wx, wy, wz], i) => (
        <group
          key={`${wx}${wz}`}
          position={[wx, wy, wz]}
          ref={(g) => {
            wheelRefs.current[i] = g;
          }}
        >
          <group rotation={[0, 0, Math.PI / 2]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.17, 0.17, 0.12, 14]} />
              <meshStandardMaterial color="#0b0f16" roughness={0.9} />
            </mesh>
            {/* Rotated frame: local +Y points to world -X, so flip to face outwards */}
            <mesh position={[0, -Math.sign(wx) * 0.062, 0]}>
              <cylinderGeometry args={[0.085, 0.085, 0.01, 10]} />
              <meshStandardMaterial color="#8e99a8" metalness={0.6} roughness={0.35} />
            </mesh>
          </group>
        </group>
      ))}

      {(isSelected || isHovered) && <GroundRing radius={1.25} color="#f5b041" opacity={isSelected ? 0.9 : 0.5} />}
    </group>
  );
}
