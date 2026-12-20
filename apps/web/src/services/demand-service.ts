import { localIsoAt, type ForecastSnapshot, type LatLng } from "@blanketrun/domain";

/**
 * Where forecasts come from.
 *
 * The plan is an hourly server-side job that fetches Open-Meteo and stores
 * need records; the browser would only read them. No backend exists yet, so
 * this build uses the sample adapter below: a
 * deterministic, clearly labelled SAMPLE forecast. It is never presented as
 * real weather, and the browser never calls the weather API itself.
 */
export interface ForecastService {
  kind: "sample" | "live";
  label: string;
  detail: string;
  forecastFor(location: LatLng, nowMs: number): Promise<ForecastSnapshot | null>;
}

const SAMPLE_OFFSET_SECONDS = 19_800; // the sample sites are in Delhi (UTC+05:30)

/** Small, stable per-location variation so shelters do not all read the same. */
function jitter(location: LatLng) {
  const x = Math.sin(location.lat * 12.9898 + location.lng * 78.233) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 0.6;
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * A scripted winter week: tonight 7 °C, a milder night, then a cold wave
 * (about 1.5 °C) two nights out. Times follow the visitor's real date so
 * "tonight" always means tonight.
 */
export function buildSampleForecast(location: LatLng, nowMs: number): ForecastSnapshot {
  const offset = SAMPLE_OFFSET_SECONDS;
  const nowLocal = localIsoAt(nowMs, offset);
  const today = nowLocal.slice(0, 10);
  const tonightStart = Number(nowLocal.slice(11, 13)) < 8 ? addDays(today, -1) : today;
  const start = addDays(tonightStart, -1);
  const j = jitter(location);

  const nightMin = [9.2, 7.0, 8.6, 1.5, 3.2, 6.0]; // nights starting start+0 .. start+5
  const dayMax = [18.5, 17.2, 16.4, 11.8, 12.5, 15.0];
  const anchors: [number, number][] = [];
  for (let k = 0; k < nightMin.length; k++) {
    anchors.push([24 * k + 14, dayMax[k]! + j]);
    anchors.push([24 * k + 29, nightMin[k]! + j]);
  }
  const hours = 24 * 5;
  const time: string[] = [];
  const temperatureC: number[] = [];
  for (let i = 0; i < hours; i++) {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCHours(i);
    time.push(d.toISOString().slice(0, 16));
    const after = anchors.findIndex(([h]) => h >= i);
    const a = anchors[Math.max(0, after - 1)]!;
    const b = anchors[Math.max(0, after)] ?? a;
    const t = b[0] === a[0] ? 0 : (i - a[0]) / (b[0] - a[0]);
    const eased = (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;
    temperatureC.push(Math.round((a[1] + (b[1] - a[1]) * eased) * 10) / 10);
  }
  return {
    source: "sample",
    latitude: location.lat,
    longitude: location.lng,
    timezone: "Asia/Kolkata",
    utcOffsetSeconds: offset,
    time,
    temperatureC,
    precipitationMm: time.map(() => 0),
    snowfallCm: time.map(() => 0),
    retrievedAt: new Date(nowMs).toISOString(),
  };
}

export const sampleForecastService: ForecastService = {
  kind: "sample",
  label: "Sample forecast",
  detail:
    "Scripted forecast for the demonstration. Live operations use Open-Meteo forecasts, read on the server every hour.",
  forecastFor: async (location, nowMs) => buildSampleForecast(location, nowMs),
};

export const forecastService: ForecastService = sampleForecastService;
