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
import { LeaseLostError, type WriteGuard } from "../store/lease-lock";

import type { AlertSink, NeedRepo, RunLog, ShelterProfile, ShelterRepo } from "../store/types";

export const COLD_WAVE_JOB = "cold-wave";
export const COLD_WAVE_ALERT_JOB = "cold-wave-alert";
/** Lease name for the hourly run (see handlers/cold-wave-scheduled.ts). */
export const COLD_WAVE_LOCK = "cold-wave-demand";

export interface ColdWaveDeps {
  shelters: ShelterRepo;
  needs: NeedRepo;
  forecasts: ForecastStore;
  runs: RunLog;
  alerts: AlertSink | null;
  fetch: FetchLike;
  timeoutMs: number;
  reuseMinutes: number;
  policy?: DemandPolicy;
}

/**
 * How the run is controlled from outside: the scheduled handler runs it under
 * the `cold-wave-demand` lease and passes its fencing guard and liveness check.
 */
export interface ColdWaveControl {
  /** False once the lease is lost or the Lambda is close to its timeout: start no new work. */
  canContinue(): boolean;
  /** Fences every write to the lease; undefined only in tests and local previews. */
  guard(): WriteGuard | undefined;
}

const ALWAYS: ColdWaveControl = { canContinue: () => true, guard: () => undefined };

export interface ColdWaveRunSummary {
  skippedRun: boolean;
  shelters: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  /** Shelters with valid coordinates for which no forecast could be obtained. */
  forecastUnavailable: number;
  /** Shelters not reached because the lease or time ran out. */
  notStarted: number;
  forecastRequests: number;
  coldWave: boolean;
  alert: "none" | "sent" | "already-sent" | "failed";
}

/**
 * Thrown after the run is recorded as PARTIAL or FAILED, so the invocation
 * fails visibly (Lambda Errors metric) and Lambda's async retry runs it again.
 * Retries are safe: unchanged need records are not rewritten and stored
 * forecasts are reused.
 */
export class ColdWaveIncompleteError extends Error {
  override name = "ColdWaveIncompleteError";
  constructor(readonly summary: ColdWaveRunSummary) {
    super(
      `Cold-wave run incomplete: ${summary.failed} failed, ${summary.forecastUnavailable} without forecast, ${summary.notStarted} not started, alert ${summary.alert}`,
    );
  }
}

/** Hour bucket used to make repeated scheduler deliveries no-ops once an hour succeeded. */
export function hourBucket(nowMs: number) {
  return new Date(nowMs).toISOString().slice(0, 13);
}

async function writeOutcome(
  deps: ColdWaveDeps,
  control: ColdWaveControl,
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
  // The engine writes only machine suggestions; a manager's decision on the
  // previous revision is carried over untouched (domain need-record merge).
  const write =
    result.kind === "created"
      ? (await deps.needs.create(result.record, control.guard())) === "ok"
      : (await deps.needs.replace(result.record, previous!.revision, control.guard())) === "ok";
  if (write) return result.kind;
  // Someone (a shelter decision, or an on-demand recalculation) wrote first.
  // Re-read and merge once; the merge never touches the shelter's decision.
  if (attempt === 0) return writeOutcome(deps, control, profile, snapshot, nowMs, 1);
  throw new Error(`Need record for ${profile.shelterId} kept changing; will retry`);
}

/** Runs `fn` over items with at most `limit` in flight, stopping new starts when `go()` is false. */
async function eachLimited<T>(items: T[], limit: number, go: () => boolean, fn: (item: T) => Promise<void>) {
  let next = 0;
  let notStarted = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]!;
      if (!go()) {
        notStarted++;
        continue;
      }
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return notStarted;
}

/**
 * Hourly cold-wave processing.
 *
 * EventBridge Scheduler → this function → Open-Meteo → demand engine → DynamoDB.
 *
 * - One run at a time: the handler holds the `cold-wave-demand` lease and every
 *   write is fenced to it.
 * - Run record per hour (RUN#cold-wave / <hour>): RUNNING → SUCCEEDED, PARTIAL
 *   or FAILED, with attempts and failure reasons. Only a SUCCEEDED hour makes a
 *   repeat delivery a no-op; anything else runs again.
 * - Incomplete work (a failed shelter, no forecast, a failed alert, or the lease
 *   or time running out) is recorded, then thrown as ColdWaveIncompleteError.
 * - Idempotent: need records are only rewritten when their inputs change, and
 *   the cold-wave alert is sent once per night (marked only after it was sent).
 * - Shelters are processed independently: one failure never loses another's update.
 */
export async function runColdWave(
  deps: ColdWaveDeps,
  nowMs: number,
  opts: { force?: boolean; control?: ColdWaveControl } = {},
): Promise<ColdWaveRunSummary> {
  const policy = deps.policy ?? DEFAULT_DEMAND_POLICY;
  const control = opts.control ?? ALWAYS;
  const bucket = hourBucket(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const summary: ColdWaveRunSummary = {
    skippedRun: false,
    shelters: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
    forecastUnavailable: 0,
    notStarted: 0,
    forecastRequests: 0,
    coldWave: false,
    alert: "none",
  };

  const previousRun = await deps.runs.get(COLD_WAVE_JOB, bucket);
  if (!opts.force && previousRun?.status === "SUCCEEDED") {
    log.info("cold_wave.already_ran", { bucket });
    return { ...summary, skippedRun: true };
  }
  await deps.runs.begin(COLD_WAVE_JOB, bucket, nowIso, control.guard());
  const failures: string[] = [];

  try {
    const shelters = await deps.shelters.list();
    summary.shelters = shelters.length;

    // One forecast per ~1 km cell, fetched one at a time to stay gentle on the free API.
    const forecasts = new Map<string, { snapshot: ForecastSnapshot; origin: ForecastOrigin } | null>();
    for (const s of shelters) {
      const position = { lat: s.latitude, lng: s.longitude };
      if (!isValidLatLng(position)) continue;
      const key = forecastCacheKey(position.lat, position.lng);
      if (forecasts.has(key)) continue;
      if (!control.canContinue()) break;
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
    const skippedForTime = await eachLimited(
      shelters,
      8,
      () => control.canContinue(),
      async (s) => {
        const position = { lat: s.latitude, lng: s.longitude };
        const valid = isValidLatLng(position);
        const key = valid ? forecastCacheKey(position.lat, position.lng) : null;
        try {
          if (key && !forecasts.has(key)) {
            // The fetch loop stopped early (lease or time); this shelter is not done.
            summary.notStarted++;
            return;
          }
          const got = key ? forecasts.get(key) : null;
          if (!got) {
            await deps.shelters.saveForecastSummary(
              s.shelterId,
              {
                periodKey: null,
                minTemperatureC: null,
                retrievedAt: null,
                origin: valid ? "unavailable" : "no-coordinates",
                urgency: null,
                status: "NO_FORECAST",
                updatedAt: nowIso,
              },
              control.guard(),
            );
            summary.skipped++;
            if (valid) {
              summary.forecastUnavailable++;
              failures.push(`${s.shelterId}: no forecast`);
            }
            return;
          }
          const outcome = await writeOutcome(deps, control, s, got.snapshot, nowMs);
          const { freshness } = forecastFreshness(got.snapshot.retrievedAt, nowMs, policy);
          const night = tonightPeriod(got.snapshot, nowMs, policy);
          const stored = night ? await deps.needs.get(s.shelterId, night.periodKey) : null;
          await deps.shelters.saveForecastSummary(
            s.shelterId,
            {
              periodKey: night?.periodKey ?? null,
              minTemperatureC: night?.minTemperatureC ?? null,
              retrievedAt: got.snapshot.retrievedAt,
              origin: got.origin,
              urgency: stored?.urgency ?? null,
              status:
                freshness === "EXPIRED" ? "FORECAST_EXPIRED" : night?.status === "OK" ? "OK" : "INSUFFICIENT_DATA",
              updatedAt: nowIso,
            },
            control.guard(),
          );
          coldWaveInputs.push({
            shelterId: s.shelterId,
            occupancy: s.occupancy,
            existing: s.stock,
            utcOffsetSeconds: got.snapshot.utcOffsetSeconds,
            nights: upcomingNights(got.snapshot, nowMs, 3, policy),
            retrievedAt: got.snapshot.retrievedAt,
            freshness,
          });
          summary[outcome]++;
        } catch (err) {
          if (err instanceof LeaseLostError) throw err;
          summary.failed++;
          failures.push(`${s.shelterId}: ${errorName(err)}`);
          log.error("cold_wave.shelter_failed", {
            shelterId: s.shelterId,
            error: errorName(err),
            message: errorMessage(err),
          });
        }
      },
    );

    summary.notStarted += skippedForTime;

    // Campaign check. Free centre stock is not known to this job, so the alert
    // reports demand; the dashboard compares it with live stock.
    const campaign = detectColdWave(coldWaveInputs, { BLANKET: 0, JACKET: 0 }, nowMs, policy);
    summary.coldWave = campaign.active;
    if (campaign.active && deps.alerts) {
      const night = campaign.expectedPeriodKey;
      const sent = await deps.runs.get(COLD_WAVE_ALERT_JOB, night);
      if (sent?.status === "SUCCEEDED") {
        summary.alert = "already-sent";
      } else if (control.canContinue()) {
        try {
          await deps.alerts.publish(
            `Blanket Run: COLD WAVE EXPECTED IN ${campaign.hoursAhead} HOURS`,
            [
              `Forecast minimum ${campaign.expectedMinC.toFixed(1)}°C on the night starting ${campaign.expectedNightStartLocal} (local time).`,
              `${campaign.affected.length} shelter(s) affected.`,
              `Additional demand that night: ${campaign.projectedAdditional.BLANKET} blankets, ${campaign.projectedAdditional.JACKET} jackets.`,
              `Forecast retrieved ${campaign.oldestRetrievedAt} (${campaign.worstFreshness.toLowerCase()}). Forecasts can change.`,
            ].join("\n"),
          );
          // Marked only after a successful publish: a failed send is retried.
          // At-least-once: if this marker write fails, the alert may repeat once.
          await deps.runs.finish(COLD_WAVE_ALERT_JOB, night, { status: "SUCCEEDED" }, nowIso, control.guard());
          summary.alert = "sent";
        } catch (err) {
          if (err instanceof LeaseLostError) throw err;
          summary.alert = "failed";
          failures.push(`alert: ${errorName(err)}`);
          log.error("cold_wave.alert_failed", { error: errorName(err), message: errorMessage(err) });
        }
      }
    }
  } catch (err) {
    if (err instanceof LeaseLostError) {
      // Another worker owns the run now; it records its own outcome. Writing
      // ours would be a stale write, and the guard would refuse it anyway.
      log.error("cold_wave.lease_lost", { bucket, message: errorMessage(err) });
      throw err;
    }
    failures.push(`run: ${errorName(err)}`);
    await deps.runs
      .finish(COLD_WAVE_JOB, bucket, { status: "FAILED", summary: { ...summary }, failures }, nowIso, control.guard())
      .catch((e: unknown) => log.error("cold_wave.record_failed", { error: errorMessage(e) }));
    throw err;
  }

  const allFailed = summary.shelters > 0 && summary.failed === summary.shelters;
  const incomplete =
    summary.failed > 0 || summary.forecastUnavailable > 0 || summary.notStarted > 0 || summary.alert === "failed";
  const status = allFailed ? "FAILED" : incomplete ? "PARTIAL" : "SUCCEEDED";
  await deps.runs.finish(COLD_WAVE_JOB, bucket, { status, summary: { ...summary }, failures }, nowIso, control.guard());
  log.info("cold_wave.run_complete", { ...summary, status, policy: policy.version });
  if (status !== "SUCCEEDED") throw new ColdWaveIncompleteError(summary);
  return summary;
}
