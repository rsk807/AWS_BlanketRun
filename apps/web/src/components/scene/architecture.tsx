import React, { useEffect, useMemo } from "react";
import * as THREE from "three";

import { SIGN, layoutSign, type SignLayout } from "@/lib/sign-layout";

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

const SIGN_FONT_FAMILY = '"Manrope Variable", system-ui, sans-serif';
/** Texture resolution of the board face. */
const SIGN_PX_PER_M = 440;
const BOARD_DEPTH = 0.05;
const BOARD_BOTTOM = 0.36;
const FRAME = 0.035;
const POST = 0.07;

interface DrawnSign {
  layout: SignLayout;
  texture: THREE.CanvasTexture;
}

/** Lays out and paints a board face once the brand font is available. */
function useSignFace(text: string, accent: string, maxWidth: number) {
  const [sign, setSign] = React.useState<DrawnSign | null>(null);

  useEffect(() => {
    let cancelled = false;
    let made: THREE.CanvasTexture | null = null;
    const draw = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.font = `700 100px ${SIGN_FONT_FAMILY}`;
      const layout = layoutSign(text, maxWidth, (line) => ctx.measureText(line).width / 100);

      canvas.width = Math.ceil(layout.width * SIGN_PX_PER_M);
      canvas.height = Math.ceil(layout.height * SIGN_PX_PER_M);
      const w = canvas.width;
      const h = canvas.height;
      // Painted board with a thin accent rule along the top.
      ctx.fillStyle = "#0f1a2b";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, w, Math.round(0.028 * SIGN_PX_PER_M));

      const fontPx = layout.font * SIGN_PX_PER_M;
      ctx.font = `700 ${fontPx}px ${SIGN_FONT_FAMILY}`;
      ctx.fillStyle = "#f1f5f9";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      // Centre the block on its real ink extents, not the font's em box.
      const lineStep = fontPx * SIGN.lineHeight;
      const m = ctx.measureText("Hg");
      const ink = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const blockH = (layout.lines.length - 1) * lineStep + ink;
      const accentH = 0.028 * SIGN_PX_PER_M;
      const top = accentH + (h - accentH - blockH) / 2;
      layout.lines.forEach((line, i) => {
        ctx.fillText(line, w / 2, top + m.actualBoundingBoxAscent + i * lineStep);
      });

      made = new THREE.CanvasTexture(canvas);
      made.colorSpace = THREE.SRGBColorSpace;
      made.anisotropy = 8;
      setSign({ layout, texture: made });
    };
    // Measure and draw with the real brand font; fall back after a short wait.
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (fonts?.load) {
      Promise.race([fonts.load(`700 100px ${SIGN_FONT_FAMILY}`), new Promise((r) => setTimeout(r, 1500))]).then(
        draw,
        draw,
      );
    } else draw();
    return () => {
      cancelled = true;
      made?.dispose();
    };
  }, [text, accent, maxWidth]);

  return sign;
}

/**
 * Freestanding name board on two timber posts. The board is sized to the
 * building's real name (see `layoutSign`), so long names widen or wrap rather
 * than clip. `anchor` says which edge of the board sits at `position`, so a
 * board can grow away from an entrance or a building instead of into it.
 */
export function NameSign({
  text,
  accent,
  position,
  rotationY = 0,
  anchor = "center",
  maxWidth = 2.2,
}: {
  text: string;
  accent: string;
  position: [number, number, number];
  rotationY?: number;
  anchor?: "center" | "left" | "right";
  maxWidth?: number;
}) {
  const sign = useSignFace(text, accent, maxWidth);
  if (!sign) return null;

  const { width: w, height: h } = sign.layout;
  const offsetX = anchor === "left" ? w / 2 + POST : anchor === "right" ? -(w / 2 + POST) : 0;
  const cy = BOARD_BOTTOM + h / 2;
  const top = BOARD_BOTTOM + h + FRAME;
  const postH = top + 0.06 + 0.15; // sunk 15 cm into the ground
  const postX = w / 2 + FRAME + POST / 2;

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <group position={[offsetX, 0, 0]}>
        {/* Posts, sunk into the snow, with small drifts at their feet */}
        {[-postX, postX].map((x) => (
          <group key={x} position={[x, 0, 0]}>
            <mesh position={[0, postH / 2 - 0.15, 0]} castShadow>
              <boxGeometry args={[POST, postH, POST]} />
              <meshStandardMaterial color={PALETTE.timberDark} roughness={0.88} />
            </mesh>
            <mesh position={[0, postH - 0.15 + 0.015, 0]}>
              <boxGeometry args={[POST + 0.03, 0.03, POST + 0.03]} />
              <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
            </mesh>
            <mesh position={[0, 0, 0]} scale={[1, 0.32, 1]}>
              <sphereGeometry args={[0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
            </mesh>
          </group>
        ))}

        {/* Board: the painted face is the box's front face, so the lettering can never z-fight */}
        <mesh position={[0, cy, 0]} castShadow>
          <boxGeometry args={[w, h, BOARD_DEPTH]} />
          <meshStandardMaterial attach="material-0" color={PALETTE.fascia} roughness={0.85} />
          <meshStandardMaterial attach="material-1" color={PALETTE.fascia} roughness={0.85} />
          <meshStandardMaterial attach="material-2" color={PALETTE.fascia} roughness={0.85} />
          <meshStandardMaterial attach="material-3" color={PALETTE.fascia} roughness={0.85} />
          <meshStandardMaterial attach="material-4" map={sign.texture} roughness={0.6} />
          <meshStandardMaterial attach="material-5" color={PALETTE.timberDark} roughness={0.85} />
        </mesh>

        {/* Timber frame around the board */}
        {[
          { p: [0, BOARD_BOTTOM + h + FRAME / 2, 0], s: [w + 2 * FRAME, FRAME, BOARD_DEPTH + 0.02] },
          { p: [0, BOARD_BOTTOM - FRAME / 2, 0], s: [w + 2 * FRAME, FRAME, BOARD_DEPTH + 0.02] },
          { p: [-(w + FRAME) / 2, cy, 0], s: [FRAME, h, BOARD_DEPTH + 0.02] },
          { p: [(w + FRAME) / 2, cy, 0], s: [FRAME, h, BOARD_DEPTH + 0.02] },
        ].map(({ p, s }) => (
          <mesh key={p.join()} position={p as [number, number, number]} castShadow>
            <boxGeometry args={s as [number, number, number]} />
            <meshStandardMaterial color={PALETTE.timberDark} roughness={0.85} />
          </mesh>
        ))}

        {/* Snow lying along the top of the frame */}
        <mesh position={[0, top + 0.018, 0]}>
          <boxGeometry args={[w + 2 * FRAME + 0.02, 0.036, BOARD_DEPTH + 0.05]} />
          <meshStandardMaterial color={PALETTE.snow} roughness={0.95} />
        </mesh>
      </group>
    </group>
  );
}
