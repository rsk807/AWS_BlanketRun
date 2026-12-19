import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";

import { useLighting } from "./lighting-presets";
import { mulberry32 } from "./village-layout";

/** Snow volume around the camera target (x/z half-extent and height). */
const HALF_EXTENT = 30;
const MAX_Y = 26;

function createFlakeTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Solid core with a short soft edge reads as a flake, not a blur.
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,0.9)");
    g.addColorStop(0.75, "rgba(245,250,255,0.35)");
    g.addColorStop(1, "rgba(240,246,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface LayerConfig {
  count: number;
  /** World-space size; ~0.5 renders a few pixels wide at overview distance. */
  size: number;
  opacity: number;
  fallSpeed: number;
  sway: number;
  seed: number;
}

/**
 * Heavy snowfall, always on. Four depths of flake (fine and distant to large
 * and close) fall at different speeds; within a layer every flake has its own
 * speed, sway and wind response, so the field never moves in lockstep.
 * Graphics quality scales the counts down on slower devices.
 */
const LAYERS: LayerConfig[] = [
  { count: 2400, size: 0.34, opacity: 0.7, fallSpeed: 1.25, sway: 0.45, seed: 7 },
  { count: 1500, size: 0.48, opacity: 0.82, fallSpeed: 1.55, sway: 0.55, seed: 19 },
  { count: 650, size: 0.72, opacity: 0.9, fallSpeed: 1.9, sway: 0.65, seed: 31 },
  { count: 110, size: 0.98, opacity: 0.78, fallSpeed: 2.3, sway: 0.75, seed: 43 },
];

function SnowLayer({
  config,
  texture,
  qualityScale,
  paused,
  color,
  opacityScale,
}: {
  config: LayerConfig;
  texture: THREE.Texture;
  qualityScale: number;
  paused: boolean;
  color: string;
  opacityScale: number;
}) {
  const count = Math.max(60, Math.floor(config.count * qualityScale));

  const { geometry, speeds, phases, sways, gusts } = useMemo(() => {
    const rand = mulberry32(config.seed);
    const positions = new Float32Array(count * 3);
    const fall = new Float32Array(count);
    const phase = new Float32Array(count);
    const sway = new Float32Array(count);
    const gust = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rand() - 0.5) * HALF_EXTENT * 2;
      positions[i * 3 + 1] = rand() * MAX_Y;
      positions[i * 3 + 2] = (rand() - 0.5) * HALF_EXTENT * 2;
      fall[i] = config.fallSpeed * (0.65 + rand() * 0.7);
      phase[i] = rand() * Math.PI * 2;
      sway[i] = config.sway * (0.5 + rand());
      // Lighter flakes catch more of the wind.
      gust[i] = 0.6 + rand() * 0.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return { geometry: geo, speeds: fall, phases: phase, sways: sway, gusts: gust };
  }, [count, config.seed, config.fallSpeed, config.sway]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((state, delta) => {
    if (paused) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    // Two slow, unrelated gusts so the drift never settles into a pattern.
    const wind = Math.sin(t * 0.13) * 0.45 + Math.sin(t * 0.047 + 1.3) * 0.25 + 0.15;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      arr[idx + 1] -= speeds[i] * dt;
      arr[idx] += (Math.sin(t * 0.7 + phases[i]) * sways[i] + wind * gusts[i]) * dt;
      arr[idx + 2] += Math.cos(t * 0.5 + phases[i]) * sways[i] * 0.6 * dt;

      if (arr[idx + 1] < 0) {
        // Land, then re-enter at the top somewhere new, so no column repeats.
        arr[idx + 1] += MAX_Y;
        arr[idx] = (Math.random() - 0.5) * HALF_EXTENT * 2;
        arr[idx + 2] = (Math.random() - 0.5) * HALF_EXTENT * 2;
      }
      if (arr[idx] > HALF_EXTENT) arr[idx] -= HALF_EXTENT * 2;
      else if (arr[idx] < -HALF_EXTENT) arr[idx] += HALF_EXTENT * 2;
      if (arr[idx + 2] > HALF_EXTENT) arr[idx + 2] -= HALF_EXTENT * 2;
      else if (arr[idx + 2] < -HALF_EXTENT) arr[idx + 2] += HALF_EXTENT * 2;
    }
    attr.needsUpdate = true;
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial
        map={texture}
        size={config.size}
        sizeAttenuation
        transparent
        opacity={config.opacity * opacityScale}
        depthWrite={false}
        color={color}
        toneMapped={false}
        fog={false}
      />
    </points>
  );
}

export function Snowfall({ qualityScale = 1 }: { qualityScale?: number }) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const lighting = useLighting();
  const groupRef = useRef<THREE.Group>(null);
  const texture = useMemo(createFlakeTexture, []);
  useEffect(() => () => texture.dispose(), [texture]);

  // Centre the snow volume on whatever the camera is looking at.
  const controls = useThree((s) => s.controls) as unknown as { target?: THREE.Vector3 } | null;
  useFrame(() => {
    const target = controls?.target;
    if (groupRef.current && target) groupRef.current.position.set(target.x, 0, target.z);
  });

  return (
    <group ref={groupRef}>
      {LAYERS.map((layer) => (
        <SnowLayer
          key={layer.seed}
          config={layer}
          texture={texture}
          qualityScale={qualityScale}
          paused={prefersReducedMotion}
          color={lighting.flakeColor}
          opacityScale={lighting.flakeOpacity}
        />
      ))}
    </group>
  );
}
