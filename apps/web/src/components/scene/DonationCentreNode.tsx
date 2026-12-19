import React, { useEffect } from "react";
import * as THREE from "three";

import {
  ContactShadow,
  GableRoof,
  SnowDrifts,
  GroundRing,
  NameSign,
  LitWindow,
  PALETTE,
  useCladdingTexture,
  useShutterTexture,
} from "./architecture";
import { useLighting } from "./lighting-presets";
import { useLabelAnchor } from "./SceneLabels";
import { useEntityInteraction } from "./use-entity-interaction";

import type { DonationCentre, ItemType } from "@/types/domain";

const APRON_H = 0.14;

// Wrapped bundle colours on the pallets, deliberately muted.
const ITEM_BUNDLE_COLOR: Record<ItemType, string> = {
  THERMAL_BLANKET: "#b9813a",
  WINTER_COAT: "#3b4f6e",
  SLEEPING_BAG: "#3f6b66",
};

interface DepotStyle {
  hallW: number;
  hallD: number;
  hallH: number;
  annexSide: 1 | -1;
  quonset: boolean;
}

const DEPOT_STYLES: Record<string, DepotStyle> = {
  "centre-northwind": { hallW: 4.0, hallD: 2.7, hallH: 2.05, annexSide: 1, quonset: false },
  "centre-harbor": { hallW: 3.4, hallD: 2.5, hallH: 1.85, annexSide: -1, quonset: true },
};

const DEFAULT_DEPOT: DepotStyle = {
  hallW: 3.6,
  hallD: 2.6,
  hallH: 1.95,
  annexSide: 1,
  quonset: false,
};

export function DonationCentreNode({ centre }: { centre: DonationCentre }) {
  const { isSelected, isHovered, handlers } = useEntityInteraction("centre", centre.id);
  const lighting = useLighting();
  const style = DEPOT_STYLES[centre.id] ?? DEFAULT_DEPOT;
  const { hallW, hallD, hallH, annexSide } = style;

  const cladding = useCladdingTexture(PALETTE.steel, "#24344a");
  const shutter = useShutterTexture();
  useEffect(() => {
    cladding.repeat.set(hallW * 2.2, 1);
    cladding.needsUpdate = true;
    shutter.repeat.set(1, 3);
    shutter.needsUpdate = true;
  }, [cladding, shutter, hallW]);

  // Hall sits slightly off-centre so the annex balances the composition.
  const hallX = -annexSide * 0.55;
  const hallZ = -0.45;
  const hallFront = hallZ + hallD / 2;
  const eaveY = APRON_H + hallH;
  const roofRise = 0.46;

  const annexW = 1.45;
  const annexH = 1.5;
  const annexD = 1.9;
  const annexX = hallX + annexSide * (hallW / 2 + annexW / 2 - 0.02);
  const annexZ = hallZ + 0.2;

  useLabelAnchor(`centre:${centre.id}`, [
    centre.coordinates[0],
    centre.coordinates[1] + eaveY + roofRise + 1.15,
    centre.coordinates[2],
  ]);

  const apronW = hallW + annexW + 1.0;
  const apronFront = 0.15 + (hallD + 2.2) / 2;

  const doorXs = [hallX - hallW * 0.22, hallX + hallW * 0.22];

  return (
    <group position={centre.coordinates} rotation={[0, centre.rotationY ?? 0, 0]} {...handlers}>
      {/* Grounding: contact shadow and drifts along the apron edges (dock side kept clear) */}
      <ContactShadow width={hallW + annexW + 3.2} depth={hallD + 4.2} opacity={0.55} />
      <group position={[0, 0, 0.15]}>
        <SnowDrifts
          width={hallW + annexW + 1.1}
          depth={hallD + 2.3}
          seed={centre.coordinates[2]}
          skipFront={hallW + annexW + 2}
        />
      </group>

      {/* Name board on the snow beside the apron, on the side away from the annex and
          clear of the kerb where vans park. Turned a little towards the side the
          focus camera frames buildings from, so it reads face-on when selected. */}
      <NameSign
        text={centre.name}
        accent="#f5a524"
        position={[-annexSide * (apronW / 2 + 0.25), 0, apronFront - 1.0]}
        rotationY={0.35}
        anchor={annexSide === 1 ? "right" : "left"}
        maxWidth={2.3}
      />

      {/* Concrete apron */}
      <mesh position={[0, APRON_H / 2, 0.15]} receiveShadow>
        <boxGeometry args={[hallW + annexW + 1.0, APRON_H, hallD + 2.2]} />
        <meshStandardMaterial color={PALETTE.concrete} roughness={0.92} />
      </mesh>

      {/* Main logistics hall with ribbed steel cladding */}
      <mesh position={[hallX, APRON_H + hallH / 2, hallZ]} castShadow receiveShadow>
        <boxGeometry args={[hallW, hallH, hallD]} />
        <meshStandardMaterial map={cladding} roughness={0.62} metalness={0.25} />
      </mesh>
      <GableRoof
        width={hallW}
        depth={hallD}
        rise={roofRise}
        overhang={0.18}
        position={[hallX, eaveY, hallZ]}
        wallColor={PALETTE.steel}
        trimColor="#1b2533"
        icicles
      />

      {/* Clerestory light band under the eave */}
      <mesh position={[hallX, eaveY - 0.26, hallFront + 0.012]}>
        <planeGeometry args={[hallW - 0.5, 0.16]} />
        <meshStandardMaterial
          color={PALETTE.glassCool}
          emissive="#8cc4f5"
          emissiveIntensity={0.9 * lighting.windowGlow}
          toneMapped={false}
        />
      </mesh>

      {/* Raised loading dock */}
      <mesh position={[hallX, APRON_H + 0.2, hallFront + 0.42]} castShadow receiveShadow>
        <boxGeometry args={[hallW - 0.3, 0.4, 0.84]} />
        <meshStandardMaterial color="#6a7584" roughness={0.9} />
      </mesh>
      <mesh position={[hallX, APRON_H + 0.41, hallFront + 0.42]} receiveShadow>
        <boxGeometry args={[hallW - 0.36, 0.02, 0.8]} />
        <meshStandardMaterial color={PALETTE.snowShade} roughness={0.95} />
      </mesh>

      {/* Two roll-up doors: one lit and half open, one closed */}
      {doorXs.map((dx, i) => {
        const open = i === 0;
        const doorH = 1.2;
        const doorW = 1.05;
        const doorBase = APRON_H + 0.42;
        return (
          <group key={dx} position={[dx, doorBase, hallFront + 0.012]}>
            {open && (
              <mesh position={[0, doorH * 0.3, -0.002]}>
                <planeGeometry args={[doorW, doorH * 0.6]} />
                <meshStandardMaterial
                  color="#ffd9a0"
                  emissive="#f0a040"
                  emissiveIntensity={0.9 * lighting.windowGlow}
                  toneMapped={false}
                />
              </mesh>
            )}
            <mesh position={[0, open ? doorH * 0.8 : doorH / 2, 0.004]}>
              <planeGeometry args={[doorW, open ? doorH * 0.4 : doorH]} />
              <meshStandardMaterial map={shutter} roughness={0.55} metalness={0.3} />
            </mesh>
            {/* Door frame */}
            <mesh position={[0, doorH + 0.04, 0.02]}>
              <boxGeometry args={[doorW + 0.14, 0.08, 0.05]} />
              <meshStandardMaterial color="#1b2533" roughness={0.7} />
            </mesh>
            {/* Dock bumpers */}
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * (doorW / 2 + 0.02), -0.15, 0.86]}>
                <boxGeometry args={[0.1, 0.18, 0.06]} />
                <meshStandardMaterial color="#0f141c" roughness={0.95} />
              </mesh>
            ))}
          </group>
        );
      })}

      {/* Steel canopy over the dock, snow on top */}
      <group position={[hallX, APRON_H + 1.84, hallFront + 0.55]} rotation={[0.08, 0, 0]}>
        <mesh castShadow>
          <boxGeometry args={[hallW - 0.1, 0.07, 1.1]} />
          <meshStandardMaterial color="#1b2533" roughness={0.6} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
          <boxGeometry args={[hallW - 0.16, 0.06, 1.04]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
        </mesh>
      </group>
      <pointLight
        position={[doorXs[0], APRON_H + 1.4, hallFront + 1.1]}
        intensity={2.6 * lighting.pointLight}
        distance={4.5}
        decay={2}
        color="#ffc27a"
      />

      {/* Office annex: flat roof with parapet, warm glazing, amber sign band */}
      <group position={[annexX, 0, annexZ]}>
        <mesh position={[0, APRON_H + annexH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[annexW, annexH, annexD]} />
          <meshStandardMaterial color="#3a4b61" roughness={0.8} />
        </mesh>
        <mesh position={[0, APRON_H + annexH + 0.06, 0]} castShadow>
          <boxGeometry args={[annexW + 0.08, 0.12, annexD + 0.08]} />
          <meshStandardMaterial color="#1f2a38" roughness={0.8} />
        </mesh>
        <mesh position={[0, APRON_H + annexH + 0.14, 0]} receiveShadow>
          <boxGeometry args={[annexW - 0.06, 0.06, annexD - 0.06]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
        </mesh>
        {/* Rooftop plant unit */}
        <mesh position={[annexSide * -0.15, APRON_H + annexH + 0.33, -0.3]} castShadow>
          <boxGeometry args={[0.55, 0.32, 0.5]} />
          <meshStandardMaterial color="#56606e" roughness={0.6} metalness={0.3} />
        </mesh>
        <mesh position={[annexSide * -0.15, APRON_H + annexH + 0.5, -0.3]}>
          <boxGeometry args={[0.5, 0.04, 0.46]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
        </mesh>

        <LitWindow
          position={[0, APRON_H + 0.82, annexD / 2 + 0.02]}
          width={annexW - 0.4}
          height={0.62}
          frameColor="#1b2533"
          glow={1.25}
        />
        <LitWindow
          position={[annexSide * (annexW / 2 + 0.02), APRON_H + 0.85, 0]}
          rotationY={annexSide * (Math.PI / 2)}
          width={1.1}
          height={0.5}
          frameColor="#1b2533"
          glow={1.1}
        />
        {/* Amber sign band, the depot's restrained identity marker */}
        <mesh position={[0, APRON_H + annexH - 0.14, annexD / 2 + 0.03]}>
          <boxGeometry args={[annexW - 0.2, 0.12, 0.03]} />
          <meshStandardMaterial
            color="#f2b35a"
            emissive="#e08a1c"
            emissiveIntensity={1.2 * Math.max(0.5, lighting.lampGlow)}
            toneMapped={false}
          />
        </mesh>

        {/* Signal mast with a small status beacon */}
        <mesh position={[annexSide * 0.45, APRON_H + annexH + 0.6, 0.55]}>
          <cylinderGeometry args={[0.025, 0.035, 0.95, 6]} />
          <meshStandardMaterial color="#8391a3" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[annexSide * 0.45, APRON_H + annexH + 1.1, 0.55]}>
          <sphereGeometry args={[0.065, 10, 10]} />
          <meshStandardMaterial
            color="#cdeaff"
            emissive="#38bdf8"
            emissiveIntensity={isSelected || isHovered ? 2.4 : 1.1}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Pallet stacks on the apron, height reflecting sample stock per item */}
      <group position={[annexX, APRON_H, hallFront + 0.75]}>
        {centre.inventory.map((item, idx) => {
          const tiers = Math.min(4, Math.max(1, Math.round(item.availableQty / 22)));
          const px = (idx - (centre.inventory.length - 1) / 2) * 0.62;
          return (
            <group key={item.itemType} position={[px, 0, 0]}>
              <mesh position={[0, 0.05, 0]} castShadow receiveShadow>
                <boxGeometry args={[0.52, 0.1, 0.52]} />
                <meshStandardMaterial color="#7a5636" roughness={0.95} />
              </mesh>
              {Array.from({ length: tiers }).map((_, t) => (
                <mesh key={t} position={[0, 0.2 + t * 0.2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[0.46, 0.19, 0.46]} />
                  <meshStandardMaterial color={ITEM_BUNDLE_COLOR[item.itemType]} roughness={0.85} />
                </mesh>
              ))}
              <mesh position={[0, 0.11 + tiers * 0.2 + 0.015, 0]}>
                <boxGeometry args={[0.44, 0.03, 0.44]} />
                <meshStandardMaterial color={PALETTE.snow} roughness={0.93} />
              </mesh>
            </group>
          );
        })}
      </group>

      {/* Quonset overflow store (Harbor depot) */}
      {style.quonset && (
        <group position={[hallX + 0.2, 0, hallZ - hallD / 2 - 1.05]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
            <cylinderGeometry args={[0.85, 0.85, 2.4, 18, 1, false, 0, Math.PI]} />
            <meshStandardMaterial color="#5f6d6a" roughness={0.85} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]} position={[0, 0.02, 0]}>
            <cylinderGeometry args={[0.88, 0.88, 2.3, 18, 1, true, Math.PI * 0.18, Math.PI * 0.64]} />
            <meshStandardMaterial color={PALETTE.snow} roughness={0.93} side={THREE.DoubleSide} />
          </mesh>
        </group>
      )}

      {(isSelected || isHovered) && <GroundRing radius={3.5} color="#7dd3fc" opacity={isSelected ? 0.9 : 0.45} />}
    </group>
  );
}
