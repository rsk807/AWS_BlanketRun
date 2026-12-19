import {
  DEFAULT_DEMAND_POLICY,
  forecastCacheKey,
  forecastFreshness,
  openMeteoForecastUrl,
  parseOpenMeteoForecast,
  type ForecastSnapshot,
} from "@blanketrun/domain";

import { errorMessage, log } from "../log";

/**
 * Open-Meteo forecast access for the scheduled engine.
 *
 * Free, keyless use is for non-commercial projects at modest volume. We stay
 * well inside that: one request per ~1 km grid cell per hour at most, reused
 * from the stored copy in between, with a timeout and a short retry.
 */

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class ForecastUnavailableError extends Error {
  override name = "ForecastUnavailableError";
}

export async function fetchOpenMeteo(
  latitude: number,
  longitude: number,
  opts: { fetch: FetchLike; timeoutMs: number; retries?: number; now?: () => number },
): Promise<ForecastSnapshot> {
  const url = openMeteoForecastUrl(latitude, longitude);
  const retries = opts.retries ?? 2;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      const res = await opts.fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
      if (res.status === 429 || res.status >= 500)
        throw new ForecastUnavailableError(`Open-Meteo responded ${res.status}`);
      if (!res.ok) {
        // 4xx other than 429 will not succeed on retry.
        throw Object.assign(new ForecastUnavailableError(`Open-Meteo responded ${res.status}`), { final: true });
      }
      const body = await res.json();
      return parseOpenMeteoForecast(body, new Date((opts.now ?? Date.now)()).toISOString());
    } catch (err) {
      lastError = err;
      if ((err as { final?: boolean }).final || (err as Error).name === "ForecastParseError") break;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ForecastUnavailableError(`Forecast unavailable: ${errorMessage(lastError)}`);
}

export interface ForecastStore {
  get(cacheKey: string): Promise<ForecastSnapshot | null>;
  put(cacheKey: string, snapshot: ForecastSnapshot): Promise<void>;
}

export type ForecastOrigin = "stored" | "network" | "stale-fallback";

/**
 * Stored copy if it is recent enough, otherwise Open-Meteo, otherwise the
 * stored copy as long as it has not expired. Returns null when there is
 * nothing trustworthy; the engine then skips the shelter instead of guessing.
 */
export async function getForecast(
  latitude: number,
  longitude: number,
  deps: { store: ForecastStore; fetch: FetchLike; timeoutMs: number; reuseMinutes: number; nowMs: number },
): Promise<{ snapshot: ForecastSnapshot; origin: ForecastOrigin } | null> {
  const key = forecastCacheKey(latitude, longitude);
  const stored = await deps.store.get(key).catch(() => null);
  if (stored) {
    const ageMin = (deps.nowMs - Date.parse(stored.retrievedAt)) / 60_000;
    if (ageMin >= 0 && ageMin < deps.reuseMinutes) return { snapshot: stored, origin: "stored" };
  }
  try {
    const snapshot = await fetchOpenMeteo(latitude, longitude, {
      fetch: deps.fetch,
      timeoutMs: deps.timeoutMs,
      now: () => deps.nowMs,
    });
    await deps.store
      .put(key, snapshot)
      .catch((err) => log.warn("forecast.store_failed", { key, error: errorMessage(err) }));
    return { snapshot, origin: "network" };
  } catch (err) {
    log.warn("forecast.fetch_failed", { key, error: errorMessage(err) });
    if (stored && forecastFreshness(stored.retrievedAt, deps.nowMs, DEFAULT_DEMAND_POLICY).freshness !== "EXPIRED") {
      return { snapshot: stored, origin: "stale-fallback" };
    }
    return null;
  }
}
