import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { useEffectiveSnow } from "@/lib/weather-visual";

import { useLighting } from "./lighting-presets";
import { mulberry32 } from "./village-layout";

import type { SnowIntensity } from "@/store/village-store";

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

const LAYERS: Record<Exclude<SnowIntensity, "off" | "forecast">, LayerConfig[]> = {
  subtle: [
    { count: 900, size: 0.42, opacity: 0.75, fallSpeed: 0.9, sway: 0.35, seed: 7 },
    { count: 260, size: 0.7, opacity: 0.85, fallSpeed: 1.2, sway: 0.45, seed: 19 },
    { count: 40, size: 0.95, opacity: 0.7, fallSpeed: 1.5, sway: 0.5, seed: 31 },
  ],
  steady: [
    { count: 2200, size: 0.45, opacity: 0.8, fallSpeed: 1.4, sway: 0.5, seed: 7 },
    { count: 650, size: 0.75, opacity: 0.9, fallSpeed: 1.8, sway: 0.6, seed: 19 },
    { count: 90, size: 0.95, opacity: 0.75, fallSpeed: 2.2, sway: 0.7, seed: 31 },
  ],
};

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

  const { geometry, speeds, phases } = useMemo(() => {
    const rand = mulberry32(config.seed);
    const positions = new Float32Array(count * 3);
    const fall = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rand() - 0.5) * HALF_EXTENT * 2;
      positions[i * 3 + 1] = rand() * MAX_Y;
      positions[i * 3 + 2] = (rand() - 0.5) * HALF_EXTENT * 2;
      fall[i] = config.fallSpeed * (0.7 + rand() * 0.6);
      phase[i] = rand() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return { geometry: geo, speeds: fall, phases: phase };
  }, [count, config.seed, config.fallSpeed]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((state, delta) => {
    if (paused) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    // A slow shared gust keeps the whole field drifting together.
    const wind = Math.sin(t * 0.13) * 0.4 + 0.15;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      arr[idx + 1] -= speeds[i] * dt;
      arr[idx] += (Math.sin(t * 0.7 + phases[i]) * config.sway + wind) * dt;
      arr[idx + 2] += Math.cos(t * 0.5 + phases[i]) * config.sway * 0.6 * dt;

      if (arr[idx + 1] < 0) arr[idx + 1] += MAX_Y;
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
  const snowIntensity = useEffectiveSnow();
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

  if (snowIntensity === "off") return null;

  return (
    <group ref={groupRef}>
      {LAYERS[snowIntensity].map((layer) => (
        <SnowLayer
          key={`${snowIntensity}-${layer.seed}`}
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
