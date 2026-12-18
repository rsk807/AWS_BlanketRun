"use client";

import React, { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useVillageStore, type SnowIntensity } from "@/store/village-store";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { mulberry32 } from "./village-layout";

const BOUNDS_XZ = 64;
const MAX_Y = 24;

function createFlakeTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(240,247,255,0.75)");
    g.addColorStop(1, "rgba(220,235,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface LayerConfig {
  count: number;
  size: number;
  opacity: number;
  fallSpeed: number;
  sway: number;
  seed: number;
}

const LAYERS: Record<Exclude<SnowIntensity, "off">, LayerConfig[]> = {
  subtle: [
    { count: 420, size: 0.16, opacity: 0.55, fallSpeed: 0.75, sway: 0.25, seed: 7 },
    { count: 140, size: 0.23, opacity: 0.6, fallSpeed: 1.0, sway: 0.35, seed: 19 },
  ],
  steady: [
    { count: 950, size: 0.17, opacity: 0.65, fallSpeed: 1.15, sway: 0.4, seed: 7 },
    { count: 320, size: 0.24, opacity: 0.7, fallSpeed: 1.5, sway: 0.55, seed: 19 },
  ],
};

function SnowLayer({
  config,
  texture,
  qualityScale,
  paused,
}: {
  config: LayerConfig;
  texture: THREE.Texture;
  qualityScale: number;
  paused: boolean;
}) {
  const count = Math.max(80, Math.floor(config.count * qualityScale));

  const { geometry, speeds, phases } = useMemo(() => {
    const rand = mulberry32(config.seed);
    const positions = new Float32Array(count * 3);
    const fall = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rand() - 0.5) * BOUNDS_XZ;
      positions[i * 3 + 1] = rand() * MAX_Y;
      positions[i * 3 + 2] = (rand() - 0.5) * BOUNDS_XZ;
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
    const half = BOUNDS_XZ / 2;
    // Gentle global wind gusts shared by all flakes.
    const wind = Math.sin(t * 0.13) * 0.35;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      arr[idx + 1] -= speeds[i] * dt;
      arr[idx] += (Math.sin(t * 0.7 + phases[i]) * config.sway + wind) * dt;
      arr[idx + 2] += Math.cos(t * 0.5 + phases[i]) * config.sway * 0.6 * dt;

      if (arr[idx + 1] < 0) arr[idx + 1] += MAX_Y;
      if (arr[idx] > half) arr[idx] -= BOUNDS_XZ;
      else if (arr[idx] < -half) arr[idx] += BOUNDS_XZ;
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
        opacity={config.opacity}
        depthWrite={false}
        color="#f4f8ff"
      />
    </points>
  );
}

export function Snowfall({ qualityScale = 1 }: { qualityScale?: number }) {
  const snowIntensity = useVillageStore((s) => s.snowIntensity);
  const prefersReducedMotion = usePrefersReducedMotion();
  const texture = useMemo(createFlakeTexture, []);
  useEffect(() => () => texture.dispose(), [texture]);

  if (snowIntensity === "off") return null;

  return (
    <group>
      {LAYERS[snowIntensity].map((layer) => (
        <SnowLayer
          key={`${snowIntensity}-${layer.seed}`}
          config={layer}
          texture={texture}
          qualityScale={qualityScale}
          paused={prefersReducedMotion}
        />
      ))}
    </group>
  );
}
