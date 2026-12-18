import React, { useEffect, useMemo } from "react";
import * as THREE from "three";

import { useLighting } from "./lighting-presets";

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
  /** Hang icicles along both eaves (main roofs only; skip on small porches). */
  icicles?: boolean;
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
  icicles = false,
}: GableRoofProps) {
  const gableGeo = useDisposable(() => createGableGeometry(width - 0.02, depth - 0.02, rise), [width, depth, rise]);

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
      position: [0, midY + nY * (boardT + snowT / 2), side * (midZ + nZ * (boardT + snowT / 2))] as [
        number,
        number,
        number,
      ],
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
      {icicles && (
        <Icicles length={roofLen - 0.2} eaveZ={run + nZ * boardT} eaveY={-overhang * Math.tan(theta) - 0.02} />
      )}
    </group>
  );
}

/** Deterministic pseudo-random value in [0, 1) for a given index and seed. */
function hash(i: number, seed: number) {
  const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Icicles hanging along both eaves of a gable roof. */
function Icicles({ length, eaveZ, eaveY }: { length: number; eaveZ: number; eaveY: number }) {
  const ref = React.useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const out: { x: number; z: number; len: number }[] = [];
    const count = Math.max(3, Math.floor(length / 0.26));
    for (const side of [1, -1]) {
      for (let i = 0; i < count; i++) {
        const r = hash(i, side + length);
        // Leave natural gaps; vary length so the row never looks combed.
        if (r < 0.28) continue;
        out.push({
          x: -length / 2 + (i + 0.5) * (length / count) + (hash(i, 7) - 0.5) * 0.08,
          z: side * eaveZ,
          len: 0.07 + r * 0.2,
        });
      }
    }
    return out;
  }, [length, eaveZ]);

  React.useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    items.forEach((it, i) => {
      m.position.set(it.x, eaveY - it.len / 2, it.z);
      m.rotation.set(Math.PI, 0, 0);
      m.scale.set(1, it.len, 1);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, eaveY]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} key={items.length}>
      <coneGeometry args={[0.022, 1, 5]} />
      <meshStandardMaterial color="#dceefc" roughness={0.15} metalness={0.05} transparent opacity={0.9} />
    </instancedMesh>
  );
}

/**
 * Soft snow drifts banked against a rectangular footprint. Mounds are placed
 * deterministically from `seed`, so every building gets its own pattern.
 */
export function SnowDrifts({
  width,
  depth,
  seed,
  skipFront = 1.6,
}: {
  width: number;
  depth: number;
  seed: number;
  /** Clear width left in front of the entrance (+Z side). */
  skipFront?: number;
}) {
  const ref = React.useRef<THREE.InstancedMesh>(null);
  const mounds = useMemo(() => {
    const out: { x: number; z: number; sx: number; sz: number; sy: number }[] = [];
    const perimeter: [number, number, number][] = []; // x, z, along-edge rotation
    const step = 0.55;
    for (let x = -width / 2; x <= width / 2; x += step) {
      perimeter.push([x, -depth / 2, 0]);
      if (Math.abs(x) > skipFront / 2) perimeter.push([x, depth / 2, 0]);
    }
    for (let z = -depth / 2 + step; z < depth / 2; z += step) {
      perimeter.push([-width / 2, z, 1]);
      perimeter.push([width / 2, z, 1]);
    }
    perimeter.forEach(([x, z, alongZ], i) => {
      const r = hash(i, seed);
      if (r < 0.35) return;
      const big = 0.35 + r * 0.45;
      out.push({
        x: x + (hash(i, seed + 3) - 0.5) * 0.2,
        z: z + (hash(i, seed + 5) - 0.5) * 0.2,
        sx: alongZ ? big * 0.7 : big * 1.4,
        sz: alongZ ? big * 1.4 : big * 0.7,
        sy: 0.1 + r * 0.14,
      });
    });
    return out;
  }, [width, depth, seed, skipFront]);

  React.useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    mounds.forEach((d, i) => {
      m.position.set(d.x, 0, d.z);
      m.scale.set(d.sx, d.sy, d.sz);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [mounds]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, mounds.length]} key={mounds.length} receiveShadow>
      <sphereGeometry args={[0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
      <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
    </instancedMesh>
  );
}

let contactShadowTexture: THREE.CanvasTexture | null = null;
function getContactShadowTexture() {
  if (contactShadowTexture) return contactShadowTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 8, 32, 32, 32);
    g.addColorStop(0, "rgba(10,18,32,0.55)");
    g.addColorStop(1, "rgba(10,18,32,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  contactShadowTexture = new THREE.CanvasTexture(canvas);
  return contactShadowTexture;
}

/**
 * Cheap ambient-occlusion stand-in: a soft dark falloff under a footprint so
 * buildings sit in the snow instead of floating on it. One shared texture.
 */
export function ContactShadow({ width, depth, opacity = 0.7 }: { width: number; depth: number; opacity?: number }) {
  const texture = useMemo(getContactShadowTexture, []);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]} renderOrder={1}>
      <planeGeometry args={[width, depth]} />
      <meshBasicMaterial map={texture} transparent opacity={opacity} depthWrite={false} />
    </mesh>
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
  const lighting = useLighting();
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
          emissiveIntensity={glow * lighting.windowGlow}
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

/**
 * Freestanding name sign: two posts and a board with the building's real name,
 * drawn once into a canvas texture after the brand font has loaded.
 */
export function NameSign({
  text,
  accent,
  position,
  rotationY = 0,
}: {
  text: string;
  accent: string;
  position: [number, number, number];
  rotationY?: number;
}) {
  const [texture, setTexture] = React.useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    let cancelled = false;
    let made: THREE.CanvasTexture | null = null;
    const draw = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = 768;
      canvas.height = 160;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#0e1828";
      ctx.fillRect(0, 0, 768, 160);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 768, 10);
      ctx.fillStyle = "#f1f5f9";
      ctx.font = '700 58px "Manrope Variable", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let size = 58;
      while (ctx.measureText(text).width > 700 && size > 30) {
        size -= 2;
        ctx.font = `700 ${size}px "Manrope Variable", system-ui, sans-serif`;
      }
      ctx.fillText(text, 384, 88);
      made = new THREE.CanvasTexture(canvas);
      made.colorSpace = THREE.SRGBColorSpace;
      made.anisotropy = 8;
      setTexture(made);
    };
    // Draw with the real brand font; fall back after a short wait.
    const fonts = document.fonts;
    if (fonts?.load) {
      Promise.race([fonts.load('700 58px "Manrope Variable"'), new Promise((r) => setTimeout(r, 1500))]).then(
        draw,
        draw,
      );
    } else draw();
    return () => {
      cancelled = true;
      made?.dispose();
    };
  }, [text, accent]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {[-0.62, 0.62].map((x) => (
        <mesh key={x} position={[x, 0.42, 0]} castShadow>
          <boxGeometry args={[0.06, 0.84, 0.06]} />
          <meshStandardMaterial color={PALETTE.fascia} roughness={0.85} />
        </mesh>
      ))}
      <mesh position={[0, 0.66, 0]} castShadow>
        <boxGeometry args={[1.42, 0.32, 0.05]} />
        <meshStandardMaterial color="#0e1828" roughness={0.7} />
      </mesh>
      {texture && (
        <mesh position={[0, 0.66, 0.027]}>
          <planeGeometry args={[1.38, 0.29]} />
          <meshStandardMaterial map={texture} roughness={0.6} />
        </mesh>
      )}
      {/* Snow along the top of the board */}
      <mesh position={[0, 0.835, 0]}>
        <boxGeometry args={[1.46, 0.035, 0.09]} />
        <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
      </mesh>
    </group>
  );
}
