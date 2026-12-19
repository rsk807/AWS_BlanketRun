import { useSyncExternalStore } from "react";

/**
 * Graphics quality for the 3D village. "auto" picks a level from what the
 * device reports; the person can override it, and the choice is remembered.
 * Every level keeps all buildings, labels, routes and selection: Low only
 * drops shadows, antialiasing, resolution and most falling snow.
 */
export type QualitySetting = "auto" | "low" | "balanced" | "high";
export type QualityLevel = Exclude<QualitySetting, "auto">;

export const QUALITY_KEY = "br-quality";
export const QUALITY_SETTINGS: QualitySetting[] = ["auto", "low", "balanced", "high"];

export interface RenderProfile {
  /** Device pixel ratio cap. */
  maxDpr: number;
  shadows: boolean;
  shadowMapSize: number;
  antialias: boolean;
  /** Scales particle counts and similar decoration (0–1). */
  detail: number;
}

export const PROFILES: Record<QualityLevel, RenderProfile> = {
  low: { maxDpr: 1, shadows: false, shadowMapSize: 512, antialias: false, detail: 0.25 },
  balanced: { maxDpr: 1.25, shadows: true, shadowMapSize: 1024, antialias: true, detail: 0.6 },
  high: { maxDpr: 2, shadows: true, shadowMapSize: 2048, antialias: true, detail: 1 },
};

export interface DeviceHints {
  /** navigator.hardwareConcurrency */
  cores?: number;
  /** navigator.deviceMemory in GB (Chromium only). */
  memoryGb?: number;
  /** Touch-first device (phones, most tablets). */
  coarsePointer?: boolean;
  /** Prefers reduced motion. */
  reducedMotion?: boolean;
}

/** The level "auto" resolves to. Conservative: unknown hardware gets Balanced, not High. */
export function resolveAutoQuality(h: DeviceHints): QualityLevel {
  if ((h.memoryGb !== undefined && h.memoryGb <= 4) || (h.cores !== undefined && h.cores <= 4)) return "low";
  if (h.coarsePointer || h.reducedMotion) return "balanced";
  if ((h.cores ?? 0) >= 8 && (h.memoryGb === undefined || h.memoryGb >= 8)) return "high";
  return "balanced";
}

/** One step down, for when the frame rate stays low under Auto. */
export function stepDown(level: QualityLevel): QualityLevel {
  return level === "high" ? "balanced" : "low";
}

export function parseQualitySetting(raw: string | null): QualitySetting {
  return QUALITY_SETTINGS.includes(raw as QualitySetting) ? (raw as QualitySetting) : "auto";
}

export function deviceHints(): DeviceHints {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    cores: nav.hardwareConcurrency || undefined,
    memoryGb: nav.deviceMemory,
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}

const listeners = new Set<() => void>();
let current: QualitySetting | null = null;

function read(): QualitySetting {
  if (current === null) {
    try {
      current = parseQualitySetting(localStorage.getItem(QUALITY_KEY));
    } catch {
      current = "auto";
    }
  }
  return current;
}

export function setQualitySetting(setting: QualitySetting) {
  current = setting;
  try {
    localStorage.setItem(QUALITY_KEY, setting);
  } catch {
    // This page only.
  }
  for (const l of listeners) l();
}

/** The saved setting; "auto" on the server and during hydration. */
export function useQualitySetting(): QualitySetting {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => "auto",
  );
}
