import { useMemo } from "react";
import * as THREE from "three";

import { useLocalHours } from "@/lib/local-clock";

export interface LightingPreset {
  sky: string;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyPosition: [number, number, number];
  fillColor: string;
  fillIntensity: number;
  exposure: number;
  /** Multiplier for warm window glow. */
  windowGlow: number;
  /** Multiplier for lamps, headlights and porch lights. */
  lampGlow: number;
  /** Multiplier for practical point lights. */
  pointLight: number;
  /** Opacity of additive light pools on the snow. */
  poolOpacity: number;
  /** Snowflake tint and opacity tuned so falling snow reads against the ground. */
  flakeColor: string;
  flakeOpacity: number;
}

/** The four hand-tuned looks. Morning and afternoon are blends of these (below). */
type BaseState = "day" | "sunset" | "dusk" | "night";

export type EnvironmentState = BaseState | "morning" | "afternoon";

const BASE: Record<BaseState, LightingPreset> = {
  // Overcast winter daylight: cool, soft and bright. Interior lights stay subtle.
  day: {
    sky: "#a9bcd2",
    fogNear: 48,
    fogFar: 150,
    hemiSky: "#e4eefb",
    hemiGround: "#8796ab",
    hemiIntensity: 1.6,
    keyColor: "#fff6ea",
    keyIntensity: 2.4,
    keyPosition: [-20, 34, 18],
    fillColor: "#cfe0ff",
    fillIntensity: 0.15,
    exposure: 0.95,
    windowGlow: 0.35,
    lampGlow: 0.25,
    pointLight: 0,
    poolOpacity: 0,
    flakeColor: "#ffffff",
    flakeOpacity: 0.95,
  },
  // Winter golden hour: a low peach sun, rose-tinted snow, lavender shadows and
  // long shadows. Colours stay muted so it reads as light, not a pink filter.
  sunset: {
    sky: "#d9b4c3",
    fogNear: 46,
    fogFar: 140,
    hemiSky: "#ffd6ce",
    hemiGround: "#8f80b8",
    hemiIntensity: 1.3,
    keyColor: "#ffbb90",
    keyIntensity: 2.45,
    keyPosition: [-34, 13, 8],
    fillColor: "#b8a8ec",
    fillIntensity: 0.35,
    exposure: 1.05,
    windowGlow: 0.85,
    lampGlow: 0.7,
    pointLight: 0.6,
    poolOpacity: 0.14,
    flakeColor: "#fff6f3",
    flakeOpacity: 0.92,
  },

  // Blue hour: cool snow, warm windows. Bridges sunset and night.
  dusk: {
    sky: "#0c1729",
    fogNear: 52,
    fogFar: 150,
    hemiSky: "#a9c6ea",
    hemiGround: "#3a4660",
    hemiIntensity: 1.05,
    keyColor: "#dce8ff",
    keyIntensity: 1.9,
    keyPosition: [-18, 30, 14],
    fillColor: "#f6b56a",
    fillIntensity: 0.22,
    exposure: 1.0,
    windowGlow: 1,
    lampGlow: 1,
    pointLight: 1,
    poolOpacity: 0.32,
    flakeColor: "#f4f8ff",
    flakeOpacity: 0.9,
  },
  // Clear winter night: moonlight on snow; windows, lamps and headlights carry the scene.
  night: {
    sky: "#060c18",
    fogNear: 44,
    fogFar: 130,
    hemiSky: "#5a74a6",
    hemiGround: "#151d2d",
    hemiIntensity: 0.6,
    keyColor: "#b8ccf5",
    keyIntensity: 0.95,
    keyPosition: [-14, 30, -10],
    fillColor: "#f6b56a",
    fillIntensity: 0.12,
    exposure: 1.05,
    windowGlow: 1.3,
    lampGlow: 1.35,
    pointLight: 1.6,
    poolOpacity: 0.48,
    flakeColor: "#e8f0ff",
    flakeOpacity: 0.85,
  },
};

/**
 * A winter day in local hours. Between keyframes the environment blends
 * smoothly, so dawn and dusk unfold over roughly an hour instead of switching,
 * and morning and afternoon warm the daylight gradually.
 */
const DAY_CYCLE: [number, EnvironmentState][] = [
  [0, "night"],
  [6.25, "night"],
  [7.0, "dusk"],
  [7.6, "sunset"],
  [8.4, "morning"],
  [10.0, "day"],
  [14.0, "day"],
  [15.4, "afternoon"],
  [16.4, "sunset"],
  [17.3, "sunset"],
  [18.0, "dusk"],
  [18.8, "night"],
  [24, "night"],
];

function smoothstep(t: number) {
  return t * t * (3 - 2 * t);
}

/** Which presets apply at a local hour, and how far between them. */
export function environmentAt(hours: number): { from: EnvironmentState; to: EnvironmentState; t: number } {
  const h = ((hours % 24) + 24) % 24;
  for (let i = 0; i < DAY_CYCLE.length - 1; i++) {
    const [h0, a] = DAY_CYCLE[i];
    const [h1, b] = DAY_CYCLE[i + 1];
    if (h >= h0 && h <= h1) return { from: a, to: b, t: h1 === h0 ? 0 : smoothstep((h - h0) / (h1 - h0)) };
  }
  return { from: "night", to: "night", t: 0 };
}

/** The dominant state at a local hour. */
export function dominantState(hours: number): EnvironmentState {
  const { from, to, t } = environmentAt(hours);
  return t < 0.5 ? from : to;
}

/** A plain label for the time of day: dawn and sunrise before noon, sunset and dusk after. */
export function stageLabel(hours: number): string {
  const state = dominantState(hours);
  const am = ((hours % 24) + 24) % 24 < 12;
  switch (state) {
    case "night":
      return "Night";
    case "dusk":
      return am ? "Dawn" : "Dusk";
    case "sunset":
      return am ? "Sunrise" : "Sunset";
    case "morning":
      return "Morning";
    case "day":
      return "Daytime";
    case "afternoon":
      return "Afternoon";
  }
}

const ca = new THREE.Color();
const cb = new THREE.Color();
function mixColor(a: string, b: string, t: number) {
  return `#${ca.set(a).lerp(cb.set(b), t).getHexString()}`;
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function blendPresets(a: LightingPreset, b: LightingPreset, t: number): LightingPreset {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    sky: mixColor(a.sky, b.sky, t),
    fogNear: mix(a.fogNear, b.fogNear, t),
    fogFar: mix(a.fogFar, b.fogFar, t),
    hemiSky: mixColor(a.hemiSky, b.hemiSky, t),
    hemiGround: mixColor(a.hemiGround, b.hemiGround, t),
    hemiIntensity: mix(a.hemiIntensity, b.hemiIntensity, t),
    keyColor: mixColor(a.keyColor, b.keyColor, t),
    keyIntensity: mix(a.keyIntensity, b.keyIntensity, t),
    keyPosition: [
      mix(a.keyPosition[0], b.keyPosition[0], t),
      mix(a.keyPosition[1], b.keyPosition[1], t),
      mix(a.keyPosition[2], b.keyPosition[2], t),
    ],
    fillColor: mixColor(a.fillColor, b.fillColor, t),
    fillIntensity: mix(a.fillIntensity, b.fillIntensity, t),
    exposure: mix(a.exposure, b.exposure, t),
    windowGlow: mix(a.windowGlow, b.windowGlow, t),
    lampGlow: mix(a.lampGlow, b.lampGlow, t),
    pointLight: mix(a.pointLight, b.pointLight, t),
    poolOpacity: mix(a.poolOpacity, b.poolOpacity, t),
    flakeColor: mixColor(a.flakeColor, b.flakeColor, t),
    flakeOpacity: mix(a.flakeOpacity, b.flakeOpacity, t),
  };
}

export const LIGHTING: Record<EnvironmentState, LightingPreset> = {
  ...BASE,
  // Low winter sun after sunrise: daylight with a little of the warmth left.
  morning: blendPresets(BASE.day, BASE.sunset, 0.22),
  // Late afternoon: daylight starting to warm before sunset.
  afternoon: blendPresets(BASE.day, BASE.sunset, 0.32),
};

/** Before the first client clock tick (server render) the village shows dusk. */
const FALLBACK_HOURS = 18;

/** The lighting for a local hour. There is no manual override: it always follows the clock. */
export function presetFor(hours: number | null): LightingPreset {
  const { from, to, t } = environmentAt(hours ?? FALLBACK_HOURS);
  return blendPresets(LIGHTING[from], LIGHTING[to], t);
}

/** Current lighting, from the visitor's local time. */
export function useLighting(): LightingPreset {
  const hours = useLocalHours();
  return useMemo(() => presetFor(hours), [hours]);
}
