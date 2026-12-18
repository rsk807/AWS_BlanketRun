import { useVillageStore, type TimeOfDay } from "@/store/village-store";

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

export const LIGHTING: Record<TimeOfDay, LightingPreset> = {
  // Overcast winter daylight: cool, soft and bright. Lights are mostly off.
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
    fillIntensity: 0.15,
    exposure: 0.95,
    windowGlow: 0.35,
    lampGlow: 0.25,
    pointLight: 0,
    poolOpacity: 0,
    flakeColor: "#ffffff",
    flakeOpacity: 0.95,
  },
  // Blue hour: the signature look. Cool snow, warm windows.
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
    fillIntensity: 0.22,
    exposure: 1.0,
    windowGlow: 1,
    lampGlow: 1,
    pointLight: 1,
    poolOpacity: 0.32,
    flakeColor: "#f4f8ff",
    flakeOpacity: 0.9,
  },
  // Clear night: moonlight on snow, practical lights carry the scene.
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

export function useLighting(): LightingPreset {
  const time = useVillageStore((s) => s.timeOfDay);
  return LIGHTING[time];
}
