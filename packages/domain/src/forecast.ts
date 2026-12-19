import { DEFAULT_DEMAND_POLICY, type DemandPolicy } from "./demand-policy";

/**
 * Hourly forecast for one location, in the location's own local time.
 *
 * Open-Meteo returns local wall-clock timestamps without an offset
 * ("2026-12-19T21:00") when called with `timezone=auto`, plus the offset that
 * applies. Times are compared as local strings, so a shelter's "tonight" is
 * always its own night, wherever the server runs.
 */
export interface ForecastSnapshot {
  source: "open-meteo" | "sample";
  latitude: number;
  longitude: number;
  timezone: string;
  utcOffsetSeconds: number;
  /** Local times, "YYYY-MM-DDTHH:MM". */
  time: string[];
  temperatureC: (number | null)[];
  precipitationMm: (number | null)[];
  snowfallCm: (number | null)[];
  /**
   * When we fetched it (UTC ISO). Open-Meteo does not publish a model issue
   * time on this endpoint, so retrieval time is what we can honestly show.
   */
  retrievedAt: string;
}

export class ForecastParseError extends Error {
  override name = "ForecastParseError";
}

function numberOrNullArray(value: unknown, length: number, field: string): (number | null)[] {
  if (value === undefined) return Array.from({ length }, () => null);
  if (!Array.isArray(value) || value.length !== length) {
    throw new ForecastParseError(`hourly.${field} is missing or has the wrong length`);
  }
  return value.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
}

/** Validates an Open-Meteo /v1/forecast JSON body into a snapshot. */
export function parseOpenMeteoForecast(body: unknown, retrievedAt: string): ForecastSnapshot {
  if (!body || typeof body !== "object") throw new ForecastParseError("Forecast body is not an object");
  const b = body as Record<string, unknown>;
  const hourly = b.hourly as Record<string, unknown> | undefined;
  if (!hourly || !Array.isArray(hourly.time)) throw new ForecastParseError("hourly.time is missing");
  const time = hourly.time.filter((t): t is string => typeof t === "string");
  if (time.length !== hourly.time.length || time.length === 0) {
    throw new ForecastParseError("hourly.time contains invalid entries");
  }
  if (typeof b.utc_offset_seconds !== "number" || typeof b.timezone !== "string") {
    throw new ForecastParseError("Timezone information is missing (request with timezone=auto)");
  }
  return {
    source: "open-meteo",
    latitude: Number(b.latitude),
    longitude: Number(b.longitude),
    timezone: b.timezone,
    utcOffsetSeconds: b.utc_offset_seconds,
    time,
    temperatureC: numberOrNullArray(hourly.temperature_2m, time.length, "temperature_2m"),
    precipitationMm: numberOrNullArray(hourly.precipitation, time.length, "precipitation"),
    snowfallCm: numberOrNullArray(hourly.snowfall, time.length, "snowfall"),
    retrievedAt,
  };
}

/** Local wall-clock time "YYYY-MM-DDTHH:MM" for a UTC instant and a fixed offset. */
export function localIsoAt(utcMs: number, offsetSeconds: number) {
  return new Date(utcMs + offsetSeconds * 1000).toISOString().slice(0, 16);
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const pad = (n: number) => String(n).padStart(2, "0");

export interface NightForecast {
  /** Stable id for this night: the local date the night starts on. */
  periodKey: string;
  startLocal: string;
  endLocal: string;
  /** Lowest forecast temperature in the remaining night hours. */
  minTemperatureC: number | null;
  minAtLocal: string | null;
  hoursWithData: number;
  expectedHours: number;
  coverage: number;
  snowfallCm: number;
  precipitationMm: number;
  status: "OK" | "INSUFFICIENT_DATA";
}

/**
 * The upcoming nights for a location, starting with "tonight".
 *
 * Tonight is the night in progress if it is currently night locally (for
 * example 02:00, the night that began yesterday evening), otherwise the night
 * that starts this evening. For the night in progress only the hours still
 * ahead count, so a mild evening that has passed does not hide a cold dawn.
 */
export function upcomingNights(
  snapshot: ForecastSnapshot,
  nowMs: number,
  count = 3,
  policy: DemandPolicy = DEFAULT_DEMAND_POLICY,
): NightForecast[] {
  const { nightStartHour, nightEndHour, minHourCoverage } = policy.forecast;
  const nowLocal = localIsoAt(nowMs, snapshot.utcOffsetSeconds);
  const today = nowLocal.slice(0, 10);
  const hour = Number(nowLocal.slice(11, 13));
  const crossesMidnight = nightEndHour <= nightStartHour;
  const inMorningPart = crossesMidnight && hour < nightEndHour;
  const firstStartDate = inMorningPart ? addDays(today, -1) : today;
  // Hour currently in progress still counts.
  const nowHourLocal = `${nowLocal.slice(0, 13)}:00`;

  const nights: NightForecast[] = [];
  for (let k = 0; k < count; k++) {
    const startDate = addDays(firstStartDate, k);
    const startLocal = `${startDate}T${pad(nightStartHour)}:00`;
    const endLocal = `${crossesMidnight ? addDays(startDate, 1) : startDate}T${pad(nightEndHour)}:00`;
    const from = startLocal > nowHourLocal ? startLocal : nowHourLocal;
    if (from >= endLocal) continue; // the night is already over

    const expectedHours = Math.round((Date.parse(`${endLocal}:00Z`) - Date.parse(`${from}:00Z`)) / 3_600_000);
    let min: number | null = null;
    let minAt: string | null = null;
    let hoursWithData = 0;
    let snowfall = 0;
    let precipitation = 0;
    snapshot.time.forEach((t, i) => {
      if (t < from || t >= endLocal) return;
      const temp = snapshot.temperatureC[i];
      if (temp !== null && temp !== undefined) {
        hoursWithData++;
        if (min === null || temp < min) {
          min = temp;
          minAt = t;
        }
      }
      snowfall += snapshot.snowfallCm[i] ?? 0;
      precipitation += snapshot.precipitationMm[i] ?? 0;
    });
    const coverage = expectedHours > 0 ? hoursWithData / expectedHours : 0;
    nights.push({
      periodKey: startDate,
      startLocal,
      endLocal,
      minTemperatureC: min,
      minAtLocal: minAt,
      hoursWithData,
      expectedHours,
      coverage,
      snowfallCm: Math.round(snowfall * 10) / 10,
      precipitationMm: Math.round(precipitation * 10) / 10,
      status: min !== null && coverage >= minHourCoverage ? "OK" : "INSUFFICIENT_DATA",
    });
  }
  return nights;
}

export type ForecastFreshness = "FRESH" | "STALE" | "EXPIRED";

export function forecastFreshness(
  retrievedAt: string,
  nowMs: number,
  policy: DemandPolicy = DEFAULT_DEMAND_POLICY,
): { freshness: ForecastFreshness; ageMinutes: number } {
  const ageMinutes = Math.max(0, Math.round((nowMs - Date.parse(retrievedAt)) / 60_000));
  if (!Number.isFinite(ageMinutes)) return { freshness: "EXPIRED", ageMinutes: Number.POSITIVE_INFINITY };
  if (ageMinutes <= policy.forecast.freshForMinutes) return { freshness: "FRESH", ageMinutes };
  if (ageMinutes <= policy.forecast.expiresAfterMinutes) return { freshness: "STALE", ageMinutes };
  return { freshness: "EXPIRED", ageMinutes };
}

/**
 * Builds the Open-Meteo request for a location. Coordinates are rounded to
 * ~1 km, which is far finer than the model grid and lets nearby shelters share
 * one cached response.
 */
export function openMeteoForecastUrl(latitude: number, longitude: number, forecastDays = 4) {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    hourly: "temperature_2m,precipitation,snowfall",
    timezone: "auto",
    forecast_days: String(forecastDays),
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

/** Cache key for a location's forecast (same rounding as the request). */
export function forecastCacheKey(latitude: number, longitude: number) {
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}
