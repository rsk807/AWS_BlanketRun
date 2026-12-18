"use client";

import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Delivery } from "@/types/domain";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";
import { GroundRing, PALETTE } from "./architecture";
import { routeAroundRoundabout } from "./village-layout";

const LANE_OFFSET = 0.42;
const LABEL_HEIGHT = 1.7;

/**
 * Sample-data van that shuttles back and forth along its route so the scene
 * shows movement. Route progress is visual only; it is not tracked state.
 */
export function DeliveryVehicle({ delivery }: { delivery: Delivery }) {
  const vehicleRef = useRef<THREE.Group>(null);
  const progressRef = useRef(delivery.initialProgress);
  const directionRef = useRef<1 | -1>(1);
  const prefersReducedMotion = usePrefersReducedMotion();
  const { isSelected, isHovered, handlers } = useEntityInteraction("delivery", delivery.id);

  const pos = useRef(new THREE.Vector3());
  const lane = useRef(new THREE.Vector3());
  const laneTarget = useRef(new THREE.Vector3());
  const placed = useRef(false);

  const labelAnchorRef = useLabelAnchor(`delivery:${delivery.id}`, [
    delivery.waypoints[0]?.[0] ?? 0,
    LABEL_HEIGHT,
    delivery.waypoints[0]?.[2] ?? 0,
  ]);

  const { segments, totalLength } = useMemo(() => {
    const pts = routeAroundRoundabout(delivery.waypoints).map(
      (w) => new THREE.Vector3(w[0], 0.05, w[2])
    );
    const segs: { start: THREE.Vector3; end: THREE.Vector3; dir: THREE.Vector3; len: number }[] = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = pts[i].distanceTo(pts[i + 1]);
      if (len === 0) continue;
      segs.push({
        start: pts[i],
        end: pts[i + 1],
        dir: pts[i + 1].clone().sub(pts[i]).normalize(),
        len,
      });
      total += len;
    }
    return { segments: segs, totalLength: Math.max(total, 0.001) };
  }, [delivery.waypoints]);

  useFrame((_, delta) => {
    const group = vehicleRef.current;
    if (!group || segments.length === 0) return;

    const dt = prefersReducedMotion ? 0 : Math.min(delta, 0.05);
    progressRef.current += delivery.speed * directionRef.current * dt;
    if (progressRef.current >= 1) {
      progressRef.current = 1;
      directionRef.current = -1;
    } else if (progressRef.current <= 0) {
      progressRef.current = 0;
      directionRef.current = 1;
    }

    const targetDist = progressRef.current * totalLength;
    let accumulated = 0;
    let seg = segments[segments.length - 1];
    let localT = 1;
    for (const s of segments) {
      if (accumulated + s.len >= targetDist) {
        seg = s;
        localT = (targetDist - accumulated) / s.len;
        break;
      }
      accumulated += s.len;
    }

    const travel = directionRef.current;
    pos.current.lerpVectors(seg.start, seg.end, localT);
    // Drive on the right-hand lane relative to the direction of travel.
    laneTarget.current.set(-seg.dir.z, 0, seg.dir.x).multiplyScalar(LANE_OFFSET * travel);
    if (!placed.current || prefersReducedMotion) {
      lane.current.copy(laneTarget.current);
    } else {
      lane.current.lerp(laneTarget.current, 1 - Math.exp(-6 * dt));
    }
    group.position.copy(pos.current).add(lane.current);

    labelAnchorRef.current.set(group.position.x, LABEL_HEIGHT, group.position.z);

    const yaw = Math.atan2(seg.dir.x * travel, seg.dir.z * travel);
    if (!placed.current || prefersReducedMotion) {
      group.rotation.y = yaw;
    } else {
      let diff = yaw - group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      group.rotation.y += diff * Math.min(1, dt * 8);
    }
    placed.current = true;
  });

  return (
    <group ref={vehicleRef} {...handlers}>
      {/* Chassis */}
      <mesh position={[0, 0.3, 0]} castShadow>
        <boxGeometry args={[0.92, 0.2, 1.9]} />
        <meshStandardMaterial color="#141b26" roughness={0.7} />
      </mesh>

      {/* Insulated cargo box */}
      <mesh position={[0, 0.74, -0.25]} castShadow receiveShadow>
        <boxGeometry args={[0.92, 0.72, 1.3]} />
        <meshStandardMaterial color="#e9eef4" roughness={0.55} />
      </mesh>
      <mesh position={[0, 1.115, -0.25]} castShadow>
        <boxGeometry args={[0.86, 0.04, 1.24]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
      </mesh>
      {/* Amber fleet stripe */}
      <mesh position={[0, 0.6, -0.25]}>
        <boxGeometry args={[0.935, 0.09, 1.31]} />
        <meshStandardMaterial color="#d48a22" roughness={0.5} />
      </mesh>

      {/* Cab with raked windscreen */}
      <mesh position={[0, 0.6, 0.58]} castShadow>
        <boxGeometry args={[0.88, 0.5, 0.56]} />
        <meshStandardMaterial color="#2a4365" roughness={0.45} metalness={0.2} />
      </mesh>
      <mesh position={[0, 0.72, 0.87]} rotation={[-0.35, 0, 0]}>
        <boxGeometry args={[0.76, 0.3, 0.04]} />
        <meshStandardMaterial color="#0b1a2c" metalness={0.5} roughness={0.15} />
      </mesh>

      {/* Head and tail lights */}
      {[-0.3, 0.3].map((x) => (
        <React.Fragment key={x}>
          <mesh position={[x, 0.42, 0.88]}>
            <boxGeometry args={[0.16, 0.08, 0.03]} />
            <meshStandardMaterial
              color="#fff3d6"
              emissive="#ffd28a"
              emissiveIntensity={2.2}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[x, 0.46, -0.91]}>
            <boxGeometry args={[0.14, 0.07, 0.03]} />
            <meshStandardMaterial color="#b91c1c" emissive="#dc2626" emissiveIntensity={1.2} toneMapped={false} />
          </mesh>
        </React.Fragment>
      ))}

      {/* Wheels */}
      {[
        [-0.46, 0.17, 0.56],
        [0.46, 0.17, 0.56],
        [-0.46, 0.17, -0.56],
        [0.46, 0.17, -0.56],
      ].map(([wx, wy, wz]) => (
        <mesh key={`${wx}${wz}`} position={[wx, wy, wz]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.17, 0.17, 0.12, 12]} />
          <meshStandardMaterial color="#0b0f16" roughness={0.9} />
        </mesh>
      ))}

      {(isSelected || isHovered) && (
        <GroundRing radius={1.2} color="#f59e0b" opacity={isSelected ? 0.9 : 0.5} />
      )}
    </group>
  );
}
