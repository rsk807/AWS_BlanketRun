import { useFrame } from "@react-three/fiber";
import React, { useRef } from "react";

import { shelterUrgency } from "@/lib/shelter-status";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";

import { ContactShadow, GableRoof, GroundRing, LitWindow, NameSign, PALETTE, SnowDrifts } from "./architecture";
import { useLighting } from "./lighting-presets";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";

import type { Shelter, ShelterUrgency } from "@/types/domain";
import type * as THREE from "three";

interface ShelterStyle {
  hallW: number;
  hallD: number;
  wallH: number;
  rise: number;
  wallColor: string;
  trimColor: string;
  wing: "left" | "right" | null;
  storeys: 1 | 2;
  woodshed: boolean;
}

const DEFAULT_STYLE: ShelterStyle = {
  hallW: 3.4,
  hallD: 2.4,
  wallH: 1.45,
  rise: 1.0,
  wallColor: PALETTE.timber,
  trimColor: PALETTE.fascia,
  wing: null,
  storeys: 1,
  woodshed: false,
};

// Distinct but related lodge typologies so each shelter reads individually.
const SHELTER_STYLES: Record<string, Partial<ShelterStyle>> = {
  "shelter-pinecrest": {
    hallW: 3.6,
    wallColor: PALETTE.timber,
    wing: "right",
  },
  "shelter-cedarvale": {
    hallW: 3.3,
    hallD: 2.3,
    wallH: 1.4,
    rise: 0.95,
    wallColor: "#6b3a2e", // painted falu-red boards
    trimColor: "#2a1a14",
    wing: "left",
  },
  "shelter-frostbrook": {
    hallW: 2.8,
    hallD: 2.5,
    wallH: 2.15,
    rise: 1.25,
    wallColor: "#4c5d73", // painted slate-blue family lodge
    trimColor: "#e3ebf4",
    storeys: 2,
    woodshed: true,
  },
};

const PLINTH_H = 0.2;
/** Room for a name board between the entrance steps and the plinth corner. */
const SIGN_MAX_WIDTH = 1.95;
const ROOF_LABEL_CLEARANCE = 1.1;

const URGENCY_COLOR: Record<ShelterUrgency, string> = {
  CRITICAL: "#ef4444",
  HIGH: "#f59e0b",
  MEDIUM: "#38bdf8",
  LOW: "#34d399",
};

export function ShelterNode({ shelter }: { shelter: Shelter }) {
  const criticalRingRef = useRef<THREE.Mesh>(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const { isSelected, isHovered, handlers } = useEntityInteraction("shelter", shelter.id);
  const lighting = useLighting();

  const style: ShelterStyle = { ...DEFAULT_STYLE, ...SHELTER_STYLES[shelter.id] };
  const { hallW, hallD, wallH, rise, wallColor, trimColor, wing, storeys } = style;
  const eaveY = PLINTH_H + wallH;
  const front = hallD / 2;

  useLabelAnchor(`shelter:${shelter.id}`, [
    shelter.coordinates[0],
    shelter.coordinates[1] + eaveY + rise + ROOF_LABEL_CLEARANCE,
    shelter.coordinates[2],
  ]);

  // Only a genuinely critical shelter (derived from its live stock and beds) gets a marker.
  const isCritical = shelterUrgency(shelter) === "CRITICAL";

  useFrame((state) => {
    const ring = criticalRingRef.current;
    if (!ring) return;
    if (prefersReducedMotion) {
      ring.scale.setScalar(1);
      return;
    }
    const t = state.clock.elapsedTime;
    ring.scale.setScalar(1 + Math.sin(t * 1.6) * 0.025);
  });

  const wingSign = wing === "left" ? -1 : 1;
  const wingW = 1.45;
  const wingD = 2.0;
  const wingH = wallH * 0.82;
  const plinthW = hallW + (wing ? wingW + 0.5 : 0.6);

  const frontWindowXs = hallW > 3 ? [-hallW / 2 + 0.6, hallW / 2 - 0.6] : [-hallW / 2 + 0.55, hallW / 2 - 0.55];
  const windowRows = storeys === 2 ? [PLINTH_H + 0.75, PLINTH_H + 1.65] : [PLINTH_H + 0.82];
  // Gable-end windows go on sides not covered by the wing.
  const freeSides = wing === "right" ? [-1] : wing === "left" || style.woodshed ? [1] : [-1, 1];

  return (
    <group position={shelter.coordinates} rotation={[0, shelter.rotationY ?? 0, 0]} {...handlers}>
      {/* Grounding: soft contact shadow and drifts banked against the plinth */}
      <ContactShadow width={plinthW + 2.2} depth={hallD + 3.2} />
      <group position={[0, 0, 0.1]}>
        <SnowDrifts width={plinthW + 0.1} depth={hallD + 1.0} seed={shelter.coordinates[0]} skipFront={2} />
      </group>

      {/* Name board beside the entrance steps, between the plinth and the kerb. Its
          right edge sits just left of the steps, so it grows away from the door. */}
      <NameSign
        text={shelter.name}
        accent="#7dd3fc"
        position={[-0.78, 0, front + 0.95]}
        anchor="right"
        maxWidth={SIGN_MAX_WIDTH}
      />

      {/* Cut-stone plinth and entrance steps */}
      <mesh position={[0, PLINTH_H / 2, 0.1]} receiveShadow castShadow>
        <boxGeometry args={[plinthW, PLINTH_H, hallD + 0.9]} />
        <meshStandardMaterial color={PALETTE.stone} roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.06, front + 0.85]} receiveShadow>
        <boxGeometry args={[1.2, 0.12, 0.5]} />
        <meshStandardMaterial color={PALETTE.stoneLight} roughness={0.92} />
      </mesh>

      {/* Main hall: walls, gable roof */}
      <mesh position={[0, PLINTH_H + wallH / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[hallW, wallH, hallD]} />
        <meshStandardMaterial color={wallColor} roughness={0.9} />
      </mesh>
      {/* Timber corner posts give the volume a crafted edge */}
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[(sx * hallW) / 2, PLINTH_H + wallH / 2, (sz * hallD) / 2]} castShadow>
            <boxGeometry args={[0.12, wallH, 0.12]} />
            <meshStandardMaterial color={trimColor} roughness={0.85} />
          </mesh>
        )),
      )}
      <GableRoof
        width={hallW}
        depth={hallD}
        rise={rise}
        overhang={0.28}
        position={[0, eaveY, 0]}
        wallColor={wallColor}
        trimColor={PALETTE.fascia}
        icicles
      />

      {/* Side wing with its own perpendicular gable */}
      {wing && (
        <group position={[wingSign * (hallW / 2 + wingW / 2 - 0.02), 0, 0.15]}>
          <mesh position={[0, PLINTH_H + wingH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[wingW, wingH, wingD]} />
            <meshStandardMaterial color={wallColor} roughness={0.9} />
          </mesh>
          <GableRoof
            width={wingD}
            depth={wingW}
            rise={0.62}
            overhang={0.2}
            rotationY={Math.PI / 2}
            position={[0, PLINTH_H + wingH, 0]}
            wallColor={wallColor}
            icicles
          />
          <LitWindow position={[0, PLINTH_H + 0.68, wingD / 2 + 0.02]} width={0.62} height={0.48} />
          <LitWindow
            position={[wingSign * (wingW / 2 + 0.02), PLINTH_H + 0.68, 0]}
            rotationY={wingSign * (Math.PI / 2)}
            width={0.5}
            height={0.46}
          />
        </group>
      )}

      {/* Lean-to woodshed (compact lodge only) */}
      {style.woodshed && (
        <group position={[-hallW / 2 - 0.45, 0, -0.3]}>
          <mesh position={[0, 0.48, 0]} castShadow>
            <boxGeometry args={[0.8, 0.74, 1.4]} />
            <meshStandardMaterial color={PALETTE.timberDark} roughness={0.92} />
          </mesh>
          <mesh position={[-0.06, 0.92, 0]} rotation={[0, 0, 0.32]} castShadow receiveShadow>
            <boxGeometry args={[1.08, 0.1, 1.6]} />
            <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
          </mesh>
          {/* Split logs visible at the open end */}
          {[0.3, 0.48, 0.66].map((y) => (
            <mesh key={y} position={[0.02, y, 0.71]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.32, 0.32, 0.04, 10]} />
              <meshStandardMaterial color="#8a6243" roughness={0.95} />
            </mesh>
          ))}
        </group>
      )}

      {/* Stone chimney rising through the roof */}
      <group position={[(-hallW / 2 + 0.55) * (wing === "left" ? -1 : 1), 0, -0.45]}>
        <mesh position={[0, (eaveY + rise + 0.7) / 2 + 0.1, 0]} castShadow>
          <boxGeometry args={[0.46, eaveY + rise + 0.5, 0.46]} />
          <meshStandardMaterial color={PALETTE.stone} roughness={0.95} />
        </mesh>
        <mesh position={[0, eaveY + rise + 0.74, 0]} castShadow>
          <boxGeometry args={[0.56, 0.08, 0.56]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
        </mesh>
      </group>

      {/* Cross-gable entrance porch */}
      <group position={[0, 0, front]}>
        {[-0.55, 0.55].map((px) => (
          <mesh key={px} position={[px, PLINTH_H + 0.6, 0.72]} castShadow>
            <boxGeometry args={[0.1, 1.2, 0.1]} />
            <meshStandardMaterial color={trimColor} roughness={0.85} />
          </mesh>
        ))}
        <GableRoof
          width={0.95}
          depth={1.3}
          rise={0.48}
          overhang={0.12}
          rotationY={Math.PI / 2}
          position={[0, PLINTH_H + 1.2, 0.42]}
          wallColor={wallColor}
        />
        {/* Door */}
        <mesh position={[0, PLINTH_H + 0.5, 0.02]}>
          <boxGeometry args={[0.56, 1.0, 0.05]} />
          <meshStandardMaterial color="#3a2417" roughness={0.8} />
        </mesh>
        <mesh position={[0, PLINTH_H + 0.82, 0.05]}>
          <planeGeometry args={[0.34, 0.2]} />
          <meshStandardMaterial
            color={PALETTE.glassWarm}
            emissive={PALETTE.glassWarmEmissive}
            emissiveIntensity={1.3 * lighting.windowGlow}
            toneMapped={false}
          />
        </mesh>
        {/* Porch lantern */}
        <mesh position={[0.42, PLINTH_H + 0.98, 0.08]}>
          <boxGeometry args={[0.1, 0.16, 0.1]} />
          <meshStandardMaterial
            color="#ffe2a8"
            emissive="#f5a524"
            emissiveIntensity={2.2 * lighting.lampGlow}
            toneMapped={false}
          />
        </mesh>
        <pointLight
          position={[0, PLINTH_H + 1.0, 0.9]}
          intensity={3.2 * lighting.pointLight}
          distance={5.5}
          decay={2}
          color="#ffb85c"
        />
      </group>

      {/* Front and gable-end windows */}
      {windowRows.flatMap((wy) =>
        frontWindowXs.map((wx) => <LitWindow key={`f${wy}${wx}`} position={[wx, wy, front + 0.02]} />),
      )}
      {storeys === 2 && <LitWindow position={[0, PLINTH_H + 1.65, front + 0.02]} width={0.42} height={0.5} />}
      {freeSides.flatMap((side) =>
        windowRows.map((wy) => (
          <LitWindow
            key={`s${side}${wy}`}
            position={[side * (hallW / 2 + 0.02), wy, 0.25]}
            rotationY={side * (Math.PI / 2)}
            width={0.46}
          />
        )),
      )}
      {/* Attic window in a free side gable */}
      <LitWindow
        position={[freeSides[0] * (hallW / 2 + 0.02), eaveY + rise * 0.38, 0]}
        rotationY={freeSides[0] * (Math.PI / 2)}
        width={0.3}
        height={0.32}
        mullions={false}
        glow={1.1}
      />

      {/* Status and selection cues kept to thin ground rings */}
      {isCritical && (
        <GroundRing meshRef={criticalRingRef} radius={3.15} color={URGENCY_COLOR.CRITICAL} opacity={0.6} />
      )}
      {(isSelected || isHovered) && <GroundRing radius={2.8} color="#7dd3fc" opacity={isSelected ? 0.9 : 0.45} />}
    </group>
  );
}
