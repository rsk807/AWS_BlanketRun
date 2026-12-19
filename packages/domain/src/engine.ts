import { DEFAULT_DEMAND_POLICY, type DemandPolicy } from "./demand-policy";
import { forecastFreshness, upcomingNights, type ForecastSnapshot, type NightForecast } from "./forecast";
import { applySuggestion, type NeedRecord, type SuggestionOutcome } from "./need-record";
import { assessUrgency, calculateShelterDemand, zeroCounts, type ItemCounts } from "./shelter-demand";

/**
 * One shelter, one run of the cold-wave engine. Pure, so the browser's sample
 * mode and any future server-side job get identical results.
 *
 *   forecast ─▶ tonight's minimum ─▶ band ─▶ requirement − stock ─▶ suggestion
 *                                      └──▶ urgency (after inbound deliveries)
 */

export interface ShelterEngineInput {
  shelterId: string;
  occupancy: number;
  existing: ItemCounts;
  /** Stock reserved or collected for this shelter that has not arrived yet. */
  inbound: ItemCounts;
  snapshot: ForecastSnapshot | null;
  /** Stored record for tonight's period, if any (load it with tonightPeriod()). */
  previous: NeedRecord | null;
  nowMs: number;
  policy?: DemandPolicy;
}

export type SkipReason = "NO_FORECAST" | "FORECAST_EXPIRED" | "INSUFFICIENT_DATA";

export type ShelterEngineResult =
  | { kind: "skipped"; shelterId: string; reason: SkipReason; night: NightForecast | null }
  | (SuggestionOutcome & { shelterId: string; night: NightForecast });

/** Tonight's night window for a forecast, or null if the forecast has no usable night. */
export function tonightPeriod(snapshot: ForecastSnapshot, nowMs: number, policy = DEFAULT_DEMAND_POLICY) {
  return upcomingNights(snapshot, nowMs, 1, policy)[0] ?? null;
}

export function runShelterEngine(input: ShelterEngineInput): ShelterEngineResult {
  const policy = input.policy ?? DEFAULT_DEMAND_POLICY;
  const { snapshot, shelterId, nowMs } = input;
  if (!snapshot) return { kind: "skipped", shelterId, reason: "NO_FORECAST", night: null };

  const { freshness } = forecastFreshness(snapshot.retrievedAt, nowMs, policy);
  const night = tonightPeriod(snapshot, nowMs, policy);
  // Never create or change a suggestion from data we would not trust.
  if (freshness === "EXPIRED") return { kind: "skipped", shelterId, reason: "FORECAST_EXPIRED", night };
  if (!night || night.status !== "OK" || night.minTemperatureC === null) {
    return { kind: "skipped", shelterId, reason: "INSUFFICIENT_DATA", night };
  }

  const calc = calculateShelterDemand(
    { occupancy: input.occupancy, existing: input.existing },
    night.minTemperatureC,
    policy,
  );
  const { level } = assessUrgency(calc, input.inbound ?? zeroCounts(), policy);
  const outcome = applySuggestion(input.previous, calc, {
    shelterId,
    periodKey: night.periodKey,
    urgency: level,
    now: new Date(nowMs).toISOString(),
    forecast: {
      source: snapshot.source,
      periodStartLocal: night.startLocal,
      periodEndLocal: night.endLocal,
      minTemperatureC: night.minTemperatureC,
      minAtLocal: night.minAtLocal,
      timezone: snapshot.timezone,
      retrievedAt: snapshot.retrievedAt,
      freshness,
    },
  });
  return { ...outcome, shelterId, night };
}
