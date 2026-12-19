import {
  DEFAULT_DEMAND_POLICY,
  detectColdWave,
  forecastCacheKey,
  forecastFreshness,
  isValidLatLng,
  runShelterEngine,
  tonightPeriod,
  upcomingNights,
  type ColdWaveShelterInput,
  type DemandPolicy,
  type ForecastSnapshot,
  type NeedRecord,
} from "@blanketrun/domain";

import { getForecast, type FetchLike, type ForecastOrigin, type ForecastStore } from "../forecast/open-meteo";
import { errorMessage, errorName, log } from "../log";

import type { AlertSink, NeedRepo, RunLock, ShelterProfile, ShelterRepo } from "../store/types";

export interface ColdWaveDeps {
  shelters: ShelterRepo;
  needs: NeedRepo;
  forecasts: ForecastStore;
  lock: RunLock;
  alerts: AlertSink | null;
  fetch: FetchLike;
  timeoutMs: number;
  reuseMinutes: number;
  policy?: DemandPolicy;
}

export interface ColdWaveRunSummary {
  skippedRun: boolean;
  shelters: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  forecastRequests: number;
  coldWave: boolean;
}

/** Hour bucket used to make scheduler retries and duplicate deliveries no-ops. */
export function hourBucket(nowMs: number) {
  return new Date(nowMs).toISOString().slice(0, 13);
}

async function writeOutcome(
  deps: ColdWaveDeps,
  profile: ShelterProfile,
  snapshot: ForecastSnapshot,
  nowMs: number,
  attempt = 0,
): Promise<"created" | "updated" | "unchanged" | "skipped"> {
  const policy = deps.policy ?? DEFAULT_DEMAND_POLICY;
  const night = tonightPeriod(snapshot, nowMs, policy);
  const previous: NeedRecord | null = night ? await deps.needs.get(profile.shelterId, night.periodKey) : null;
  const result = runShelterEngine({
    shelterId: profile.shelterId,
    occupancy: profile.occupancy,
    existing: profile.stock,
    inbound: profile.inbound,
    snapshot,
    previous,
    nowMs,
    policy,
  });

  if (result.kind === "skipped") return "skipped";
  if (result.kind === "unchanged") return "unchanged";
  const write =
    result.kind === "created"
      ? (await deps.needs.create(result.record)) === "ok"
      : (await deps.needs.replace(result.record, previous!.revision)) === "ok";
  if (write) return result.kind;
  // Someone (a shelter decision, or a parallel run) wrote first. Re-read and
  // merge once; the merge never touches the shelter's decision.
  if (attempt === 0) return writeOutcome(deps, profile, snapshot, nowMs, 1);
  throw new Error(`Need record for ${profile.shelterId} kept changing; will retry next run`);
}

/**
 * Hourly cold-wave processing.
 *
 * EventBridge Scheduler → this function → Open-Meteo → demand engine → DynamoDB.
 *
 * Idempotent: a run marker per hour makes duplicate scheduler deliveries
 * no-ops, and need records are only rewritten when their inputs change.
 * Shelters are processed independently: one failure never loses another
 * shelter's update.
 */
export async function runColdWave(
  deps: ColdWaveDeps,
  nowMs: number,
  opts: { force?: boolean } = {},
): Promise<ColdWaveRunSummary> {
  const policy = deps.policy ?? DEFAULT_DEMAND_POLICY;
  const summary: ColdWaveRunSummary = {
    skippedRun: false,
    shelters: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
    forecastRequests: 0,
    coldWave: false,
  };

  if (!opts.force && !(await deps.lock.acquire("cold-wave", hourBucket(nowMs), 6 * 3600))) {
    log.info("cold_wave.already_ran", { bucket: hourBucket(nowMs) });
    return { ...summary, skippedRun: true };
  }

  const shelters = await deps.shelters.list();
  summary.shelters = shelters.length;

  // One forecast per ~1 km cell, fetched one at a time to stay gentle on the free API.
  const forecasts = new Map<string, { snapshot: ForecastSnapshot; origin: ForecastOrigin } | null>();
  for (const s of shelters) {
    const position = { lat: s.latitude, lng: s.longitude };
    if (!isValidLatLng(position)) continue;
    const key = forecastCacheKey(position.lat, position.lng);
    if (forecasts.has(key)) continue;
    const got = await getForecast(position.lat, position.lng, {
      store: deps.forecasts,
      fetch: deps.fetch,
      timeoutMs: deps.timeoutMs,
      reuseMinutes: deps.reuseMinutes,
      nowMs,
    });
    if (got?.origin === "network") summary.forecastRequests++;
    forecasts.set(key, got);
  }

  const coldWaveInputs: ColdWaveShelterInput[] = [];
  const results = await Promise.allSettled(
    shelters.map(async (s) => {
      const position = { lat: s.latitude, lng: s.longitude };
      const got = isValidLatLng(position) ? forecasts.get(forecastCacheKey(position.lat, position.lng)) : null;
      const nowIso = new Date(nowMs).toISOString();
      if (!got) {
        await deps.shelters.saveForecastSummary(s.shelterId, {
          periodKey: null,
          minTemperatureC: null,
          retrievedAt: null,
          origin: isValidLatLng(position) ? "unavailable" : "no-coordinates",
          urgency: null,
          status: "NO_FORECAST",
          updatedAt: nowIso,
        });
        return "skipped" as const;
      }
      const outcome = await writeOutcome(deps, s, got.snapshot, nowMs);
      const { freshness } = forecastFreshness(got.snapshot.retrievedAt, nowMs, policy);
      const night = tonightPeriod(got.snapshot, nowMs, policy);
      const stored = night ? await deps.needs.get(s.shelterId, night.periodKey) : null;
      await deps.shelters.saveForecastSummary(s.shelterId, {
        periodKey: night?.periodKey ?? null,
        minTemperatureC: night?.minTemperatureC ?? null,
        retrievedAt: got.snapshot.retrievedAt,
        origin: got.origin,
        urgency: stored?.urgency ?? null,
        status: freshness === "EXPIRED" ? "FORECAST_EXPIRED" : night?.status === "OK" ? "OK" : "INSUFFICIENT_DATA",
        updatedAt: nowIso,
      });
      coldWaveInputs.push({
        shelterId: s.shelterId,
        occupancy: s.occupancy,
        existing: s.stock,
        utcOffsetSeconds: got.snapshot.utcOffsetSeconds,
        nights: upcomingNights(got.snapshot, nowMs, 3, policy),
        retrievedAt: got.snapshot.retrievedAt,
        freshness,
      });
      return outcome;
    }),
  );

  results.forEach((r, i) => {
    if (r.status === "fulfilled") summary[r.value]++;
    else {
      summary.failed++;
      log.error("cold_wave.shelter_failed", {
        shelterId: shelters[i]?.shelterId,
        error: errorName(r.reason),
        message: errorMessage(r.reason),
      });
    }
  });

  // Campaign check. Free centre stock is not known to this job, so the alert
  // reports demand; the dashboard compares it with live stock.
  const campaign = detectColdWave(coldWaveInputs, { BLANKET: 0, JACKET: 0 }, nowMs, policy);
  summary.coldWave = campaign.active;
  if (campaign.active && deps.alerts) {
    const bucketKey = campaign.expectedPeriodKey;
    if (await deps.lock.acquire("cold-wave-alert", bucketKey, 3 * 86_400)) {
      await deps.alerts
        .publish(
          `Blanket Run: COLD WAVE EXPECTED IN ${campaign.hoursAhead} HOURS`,
          [
            `Forecast minimum ${campaign.expectedMinC.toFixed(1)}°C on the night starting ${campaign.expectedNightStartLocal} (local time).`,
            `${campaign.affected.length} shelter(s) affected.`,
            `Additional demand that night: ${campaign.projectedAdditional.BLANKET} blankets, ${campaign.projectedAdditional.JACKET} jackets.`,
            `Forecast retrieved ${campaign.oldestRetrievedAt} (${campaign.worstFreshness.toLowerCase()}). Forecasts can change.`,
          ].join("\n"),
        )
        .catch((err) => log.warn("cold_wave.alert_failed", { error: errorMessage(err) }));
    }
  }

  log.info("cold_wave.run_complete", { ...summary, policy: policy.version });
  if (summary.shelters > 0 && summary.failed === summary.shelters) {
    // Every shelter failed: surface it as a function error so alarms fire.
    throw new Error("Cold-wave run failed for every shelter");
  }
  return summary;
}
