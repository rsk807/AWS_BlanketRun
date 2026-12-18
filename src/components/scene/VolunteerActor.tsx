"use client";

import React, { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Volunteer } from "@/types/domain";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";
import { GroundRing } from "./architecture";

export function VolunteerActor({ volunteer }: { volunteer: Volunteer }) {
  const bodyGroupRef = useRef<THREE.Group>(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const { isSelected, isHovered, handlers } = useEntityInteraction("volunteer", volunteer.id);

  useLabelAnchor(`volunteer:${volunteer.id}`, [
    volunteer.coordinates[0],
    volunteer.coordinates[1] + 1.75,
    volunteer.coordinates[2],
  ]);

  const carrying = volunteer.status === "ASSIGNED" || volunteer.status === "DELIVERING";

  useFrame((state) => {
    const body = bodyGroupRef.current;
    if (!body) return;
    if (prefersReducedMotion) {
      body.position.y = 0;
      return;
    }
    // Subtle idle breathing; offset per volunteer so they never sync up.
    body.position.y = Math.sin(state.clock.elapsedTime * 1.8 + volunteer.coordinates[0]) * 0.015;
  });

  return (
    <group
      position={volunteer.coordinates}
      rotation={[0, volunteer.rotationY ?? 0, 0]}
      {...handlers}
    >
      {/* Generous invisible hit area: the figure itself is small on screen */}
      <mesh position={[0, 0.7, 0]} visible={false}>
        <cylinderGeometry args={[0.45, 0.45, 1.5, 8]} />
        <meshBasicMaterial />
      </mesh>

      <group ref={bodyGroupRef}>
        {/* Legs and boots */}
        {[-0.09, 0.09].map((x) => (
          <group key={x}>
            <mesh position={[x, 0.26, 0]} castShadow>
              <capsuleGeometry args={[0.065, 0.24, 4, 8]} />
              <meshStandardMaterial color="#26303f" roughness={0.85} />
            </mesh>
            <mesh position={[x, 0.06, 0.03]} castShadow>
              <boxGeometry args={[0.13, 0.12, 0.22]} />
              <meshStandardMaterial color="#1a1f28" roughness={0.9} />
            </mesh>
          </group>
        ))}

        {/* Parka (coat colour identifies the volunteer) */}
        <mesh position={[0, 0.66, 0]} castShadow>
          <capsuleGeometry args={[0.2, 0.36, 6, 12]} />
          <meshStandardMaterial color={volunteer.coatColor} roughness={0.7} />
        </mesh>
        {/* Reflective hi-vis band */}
        <mesh position={[0, 0.6, 0]}>
          <cylinderGeometry args={[0.205, 0.205, 0.05, 14, 1, true]} />
          <meshStandardMaterial color="#e5edf6" emissive="#9fb4cc" emissiveIntensity={0.35} />
        </mesh>

        {/* Arms */}
        <mesh position={[-0.24, 0.68, carrying ? 0.12 : 0.02]} rotation={[carrying ? -0.9 : 0.1, 0, 0.18]} castShadow>
          <capsuleGeometry args={[0.055, 0.26, 4, 8]} />
          <meshStandardMaterial color={volunteer.coatColor} roughness={0.7} />
        </mesh>
        <mesh position={[0.24, 0.68, carrying ? 0.12 : 0.02]} rotation={[carrying ? -0.9 : 0.1, 0, -0.18]} castShadow>
          <capsuleGeometry args={[0.055, 0.26, 4, 8]} />
          <meshStandardMaterial color={volunteer.coatColor} roughness={0.7} />
        </mesh>

        {/* Folded blanket bundle when on an assignment */}
        {carrying && (
          <group position={[0, 0.66, 0.3]}>
            <mesh castShadow>
              <boxGeometry args={[0.4, 0.2, 0.24]} />
              <meshStandardMaterial color="#b9813a" roughness={0.9} />
            </mesh>
            <mesh position={[0, 0, 0]}>
              <boxGeometry args={[0.41, 0.035, 0.245]} />
              <meshStandardMaterial color="#e8dcc6" roughness={0.9} />
            </mesh>
          </group>
        )}

        {/* Scarf, head, knit hat */}
        <mesh position={[0, 0.98, 0]}>
          <torusGeometry args={[0.13, 0.05, 8, 16]} />
          <meshStandardMaterial color="#c2410c" roughness={0.85} />
        </mesh>
        <mesh position={[0, 1.15, 0]} castShadow>
          <sphereGeometry args={[0.15, 16, 14]} />
          <meshStandardMaterial color="#e6c2a4" roughness={0.8} />
        </mesh>
        <mesh position={[0, 1.22, -0.01]} castShadow>
          <sphereGeometry args={[0.158, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
          <meshStandardMaterial color="#1e293b" roughness={0.9} />
        </mesh>
        <mesh position={[0, 1.38, -0.01]}>
          <sphereGeometry args={[0.045, 8, 8]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.9} />
        </mesh>
      </group>

      {(isSelected || isHovered) && (
        <GroundRing radius={0.5} color="#7dd3fc" opacity={isSelected ? 0.9 : 0.5} />
      )}
    </group>
  );
}
