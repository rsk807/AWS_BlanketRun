import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { findVehicle } from "@/simulation/registry";
import { SIM, type Polyline } from "@/simulation/traffic";
import { useVillageStore } from "@/store/village-store";

const WIDTH = 0.22;
const Y = 0.075;

/** Flat ribbon along a polyline in the right-hand lane, with distance-along per vertex. */
function buildRibbon(line: Polyline) {
  const pts = line.points;
  const positions: number[] = [];
  const dist: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    // Right-hand side of travel, matching where the van drives.
    const rx = -dz / len;
    const rz = dx / len;
    const cx = pts[i][0] + rx * SIM.laneOffset;
    const cz = pts[i][1] + rz * SIM.laneOffset;
    positions.push(cx - rx * WIDTH, Y, cz - rz * WIDTH, cx + rx * WIDTH, Y, cz + rz * WIDTH);
    dist.push(line.cumulative[i], line.cumulative[i]);
    if (i < pts.length - 1) {
      const a = i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("aDist", new THREE.Float32BufferAttribute(dist, 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * The selected van's route on the road: the stretch still to drive, fading
 * in front of the van, with a subtle flow towards the destination, which is
 * marked with a ring. Origin, destination and progress come from the
 * simulation; nothing here is invented.
 */
export function SelectedRoute() {
  const selected = useVillageStore((s) => s.selectedEntity);
  const vehicleId = selected?.kind === "delivery" ? selected.id : null;
  const reduced = usePrefersReducedMotion();
  const ribbon = useRef<THREE.Mesh>(null);
  const marker = useRef<THREE.Mesh>(null);
  const line = useRef<Polyline | null>(null);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        // Winding varies with route direction; draw both sides so it is always visible from above.
        side: THREE.DoubleSide,
        uniforms: {
          uTravelled: { value: 0 },
          uLength: { value: 1 },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color("#f5b041") },
        },
        vertexShader: /* glsl */ `
          attribute float aDist;
          varying float vDist;
          void main() {
            vDist = aDist;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTravelled;
          uniform float uLength;
          uniform float uTime;
          uniform vec3 uColor;
          varying float vDist;
          void main() {
            float ahead = vDist - uTravelled;
            if (ahead < 0.6) discard;
            // Fade in just ahead of the van and out at the destination.
            float alpha = smoothstep(0.6, 2.0, ahead) * (1.0 - smoothstep(uLength - 0.4, uLength, vDist));
            // Gentle chevron-like flow towards the destination.
            float flow = 0.75 + 0.25 * sin((vDist - uTime * 1.6) * 3.0);
            gl_FragColor = vec4(uColor, alpha * 0.55 * flow);
          }`,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useEffect(
    () => () => {
      ribbon.current?.geometry.dispose();
    },
    [],
  );

  useFrame((state) => {
    const mesh = ribbon.current;
    const ring = marker.current;
    if (!mesh || !ring) return;
    const v = vehicleId ? findVehicle(vehicleId) : undefined;
    const show = !!v && v.phase !== "parked";
    mesh.visible = show;
    ring.visible = show;
    if (!v || !show) return;

    const active = v.phase === "returning" ? v.inbound : v.outbound;
    if (active !== line.current) {
      line.current = active;
      mesh.geometry.dispose();
      mesh.geometry = buildRibbon(active);
      const end = active.points[active.points.length - 1];
      const before = active.points[active.points.length - 2] ?? end;
      const dx = end[0] - before[0];
      const dz = end[1] - before[1];
      const len = Math.hypot(dx, dz) || 1;
      ring.position.set(end[0] + (-dz / len) * SIM.laneOffset, 0.08, end[1] + (dx / len) * SIM.laneOffset);
    }
    material.uniforms.uTravelled.value = v.phase === "unloading" ? active.length : v.s;
    material.uniforms.uLength.value = active.length;
    material.uniforms.uTime.value = reduced ? 0 : state.clock.elapsedTime;
    const pulse = reduced ? 1 : 1 + Math.sin(state.clock.elapsedTime * 2) * 0.06;
    ring.scale.setScalar(pulse);
  });

  return (
    <group>
      <mesh ref={ribbon} material={material} renderOrder={3} visible={false} frustumCulled={false}>
        <bufferGeometry />
      </mesh>
      <mesh ref={marker} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3} visible={false}>
        <ringGeometry args={[0.7, 0.82, 40]} />
        <meshBasicMaterial color="#f5b041" transparent opacity={0.8} depthWrite={false} />
      </mesh>
    </group>
  );
}
