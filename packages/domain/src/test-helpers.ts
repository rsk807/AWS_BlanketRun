import type { ForecastSnapshot } from "./forecast";

export const IST = 19_800; // +05:30

/** Builds an hourly snapshot starting at local midnight of `startDate`. */
export function makeSnapshot(
  startDate: string,
  temps: (number | null)[],
  opts: { offsetSeconds?: number; retrievedAt?: string; lat?: number; lng?: number; snowfall?: number } = {},
): ForecastSnapshot {
  const time = temps.map((_, i) => {
    const d = new Date(`${startDate}T00:00:00Z`);
    d.setUTCHours(d.getUTCHours() + i);
    return d.toISOString().slice(0, 16);
  });
  return {
    source: "sample",
    latitude: opts.lat ?? 28.61,
    longitude: opts.lng ?? 77.21,
    timezone: "Asia/Kolkata",
    utcOffsetSeconds: opts.offsetSeconds ?? IST,
    time,
    temperatureC: temps,
    precipitationMm: temps.map(() => 0),
    snowfallCm: temps.map(() => opts.snowfall ?? 0),
    retrievedAt: opts.retrievedAt ?? "2026-12-19T06:00:00.000Z",
  };
}

/** UTC epoch ms for a local wall-clock time at a fixed offset. */
export function localToUtcMs(local: string, offsetSeconds = IST) {
  return Date.parse(`${local}:00Z`) - offsetSeconds * 1000;
}

/** 72 hourly temperatures: a flat value, with `overrides` keyed by hour index. */
export function temps72(base: number, overrides: Record<number, number | null> = {}) {
  return Array.from({ length: 72 }, (_, i) => (i in overrides ? overrides[i]! : base));
}
