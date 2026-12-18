"use client";

import React, { useEffect, useMemo } from "react";
import * as THREE from "three";

/**
 * Procedural architectural primitives shared by the village buildings.
 * Everything is generated from code: no external models or textures.
 */

export const PALETTE = {
  snow: "#edf3fa",
  snowShade: "#dbe6f2",
  fascia: "#2a2118",
  timberDark: "#3b2a1e",
  timber: "#6a4a33",
  timberWarm: "#7a5238",
  stone: "#58606c",
  stoneLight: "#6d7684",
  concrete: "#5b6675",
  steel: "#2c3e55",
  steelLight: "#3c5170",
  glassWarm: "#ffd58a",
  glassWarmEmissive: "#f3a43b",
  glassCool: "#cfe7ff",
  amber: "#d98a1c",
} as const;

/**
 * Triangular prism with its ridge running along X.
 * Base sits at y=0, spans `depth` along Z, apex at `height`.
 */
function createGableGeometry(width: number, depth: number, height: number) {
  const shape = new THREE.Shape();
  shape.moveTo(-depth / 2, 0);
  shape.lineTo(depth / 2, 0);
  shape.lineTo(0, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
  });
  // Extrusion runs along +Z; rotate so the ridge runs along X and centre it.
  geo.rotateY(Math.PI / 2);
  geo.translate(-width / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

function useDisposable<T extends { dispose: () => void }>(factory: () => T, deps: unknown[]) {
  const value = useMemo(factory, deps);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

interface GableRoofProps {
  /** Length of the ridge (along X before rotation). */
  width: number;
  /** Span of the building under the roof (along Z). */
  depth: number;
  /** Height of the ridge above the eaves. */
  rise: number;
  overhang?: number;
  position?: [number, number, number];
  rotationY?: number;
  wallColor: string;
  snowColor?: string;
  trimColor?: string;
}

/**
 * Snow-covered gable roof: wall-coloured gable infill, two sloped roof planes
 * (dark fascia board under a snow layer) and a ridge cap.
 * Origin is at the centre of the eave line (top of the walls).
 */
export function GableRoof({
  width,
  depth,
  rise,
  overhang = 0.22,
  position = [0, 0, 0],
  rotationY = 0,
  wallColor,
  snowColor = PALETTE.snow,
  trimColor = PALETTE.fascia,
}: GableRoofProps) {
  const gableGeo = useDisposable(
    () => createGableGeometry(width - 0.02, depth - 0.02, rise),
    [width, depth, rise]
  );

  const half = depth / 2;
  const theta = Math.atan2(rise, half);
  const run = half + overhang;
  const slopeLen = run / Math.cos(theta);
  const midZ = run / 2;
  const midY = (rise - overhang * Math.tan(theta)) / 2;
  const roofLen = width + overhang * 2;
  const boardT = 0.06;
  const snowT = 0.1;
  const nY = Math.cos(theta);
  const nZ = Math.sin(theta);

  const planes = [1, -1].map((side) => ({
    side,
    board: {
      position: [0, midY + nY * (boardT / 2), side * (midZ + nZ * (boardT / 2))] as [number, number, number],
      rotation: [side * theta, 0, 0] as [number, number, number],
    },
    snow: {
      position: [
        0,
        midY + nY * (boardT + snowT / 2),
        side * (midZ + nZ * (boardT + snowT / 2)),
      ] as [number, number, number],
      rotation: [side * theta, 0, 0] as [number, number, number],
    },
  }));

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh geometry={gableGeo} castShadow receiveShadow>
        <meshStandardMaterial color={wallColor} roughness={0.88} />
      </mesh>
      {planes.map(({ side, board, snow }) => (
        <group key={side}>
          <mesh position={board.position} rotation={board.rotation} castShadow>
            <boxGeometry args={[roofLen + 0.04, boardT, slopeLen + 0.04]} />
            <meshStandardMaterial color={trimColor} roughness={0.85} />
          </mesh>
          <mesh position={snow.position} rotation={snow.rotation} castShadow receiveShadow>
            <boxGeometry args={[roofLen - 0.06, snowT, slopeLen - 0.08]} />
            <meshStandardMaterial color={snowColor} roughness={0.93} />
          </mesh>
        </group>
      ))}
      {/* Ridge cap closes the seam between the two planes */}
      <mesh
        position={[0, rise + (boardT + snowT) / Math.cos(theta) - 0.04, 0]}
        rotation={[0, 0, Math.PI / 2]}
        castShadow
      >
        <cylinderGeometry args={[0.09, 0.09, roofLen - 0.06, 8]} />
        <meshStandardMaterial color={snowColor} roughness={0.93} />
      </mesh>
    </group>
  );
}

interface WindowProps {
  position: [number, number, number];
  rotationY?: number;
  width?: number;
  height?: number;
  frameColor?: string;
  glow?: number;
  cool?: boolean;
  mullions?: boolean;
}

/** Lit window pane with frame, sill and optional cross mullions. Faces +Z. */
export function LitWindow({
  position,
  rotationY = 0,
  width = 0.5,
  height = 0.56,
  frameColor = PALETTE.fascia,
  glow = 1.4,
  cool = false,
  mullions = true,
}: WindowProps) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh>
        <boxGeometry args={[width + 0.1, height + 0.1, 0.04]} />
        <meshStandardMaterial color={frameColor} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0, 0.022]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          color={cool ? PALETTE.glassCool : PALETTE.glassWarm}
          emissive={cool ? "#7fb8ec" : PALETTE.glassWarmEmissive}
          emissiveIntensity={glow}
          roughness={0.35}
          toneMapped={false}
        />
      </mesh>
      {mullions && (
        <>
          <mesh position={[0, 0, 0.03]}>
            <boxGeometry args={[0.035, height, 0.015]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
          <mesh position={[0, 0, 0.03]}>
            <boxGeometry args={[width, 0.035, 0.015]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
        </>
      )}
      {/* Snow on the sill */}
      <mesh position={[0, -height / 2 - 0.07, 0.06]}>
        <boxGeometry args={[width + 0.16, 0.05, 0.12]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.9} />
      </mesh>
    </group>
  );
}

/** Thin ground ring used for selection, hover and critical-status cues. */
export function GroundRing({
  radius,
  color,
  opacity,
  meshRef,
}: {
  radius: number;
  color: string;
  opacity: number;
  meshRef?: React.Ref<THREE.Mesh>;
}) {
  return (
    <mesh ref={meshRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
      <ringGeometry args={[radius, radius + 0.1, 64]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

/** Repeating vertical cladding texture for steel warehouse walls. */
export function useCladdingTexture(base: string, rib: string) {
  return useDisposable(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 8;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, 64, 8);
      ctx.fillStyle = rib;
      for (let x = 0; x < 64; x += 8) ctx.fillRect(x, 0, 2, 8);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }, [base, rib]);
}

/** Horizontal slat texture for roll-up loading doors. */
export function useShutterTexture() {
  return useDisposable(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#8d99a8";
      ctx.fillRect(0, 0, 8, 64);
      ctx.fillStyle = "#6c7787";
      for (let y = 0; y < 64; y += 8) ctx.fillRect(0, y, 8, 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
}
