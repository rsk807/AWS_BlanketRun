import { DEFAULT_DEMAND_POLICY, SUPPLY_ITEMS, bandForTemperature, type DemandPolicy } from "./demand-policy";
import { calculateShelterDemand, zeroCounts, type ItemCounts } from "./shelter-demand";

import type { ForecastFreshness, NightForecast } from "./forecast";

export interface ColdWaveShelterInput {
  shelterId: string;
  occupancy: number;
  existing: ItemCounts;
  /** Stock already reserved or on the road for this shelter. */
  inbound?: ItemCounts;
  utcOffsetSeconds: number;
  /** Upcoming nights, tonight first (see upcomingNights). */
  nights: NightForecast[];
  retrievedAt: string;
  freshness: ForecastFreshness;
}

export interface AffectedShelter {
  shelterId: string;
  periodKey: string;
  nightStartLocal: string;
  minTemperatureC: number;
  tonightMinC: number | null;
  /** Additional units needed on that night, from today's stock. */
  additional: ItemCounts;
}

export interface ColdWaveCampaign {
  active: true;
  expectedMinC: number;
  /** Local start of the coldest affected night. */
  expectedNightStartLocal: string;
  expectedPeriodKey: string;
  /** Hours from now until that night starts. */
  hoursAhead: number;
  affected: AffectedShelter[];
  /** Σ additional demand across affected shelters for that night. */
  projectedAdditional: ItemCounts;
  /** Projected shortage after the stock that is free for the campaign. */
  projectedShortage: ItemCounts;
  /** Donation target for the collection drive (the projected shortage). */
  suggestedCollection: ItemCounts;
  /** Oldest forecast used, so the UI can show how fresh the signal is. */
  oldestRetrievedAt: string;
  worstFreshness: ForecastFreshness;
}

export type ColdWaveResult = ColdWaveCampaign | { active: false; reason: string };

const FRESHNESS_RANK: Record<ForecastFreshness, number> = { FRESH: 0, STALE: 1, EXPIRED: 2 };

/**
 * Looks ahead for a meaningful temperature drop.
 *
 * A future night triggers a campaign for a shelter when its forecast minimum
 * is at or below the cold-wave threshold and it is either at least `dropC`
 * colder than tonight or falls in a colder demand band. Expired forecasts are
 * ignored: a campaign is never raised on data we would not act on.
 */
export function detectColdWave(
  shelters: ColdWaveShelterInput[],
  /** Free collection-centre stock (not held, not on the road). */
  availableForCampaign: ItemCounts,
  nowMs: number,
  policy: DemandPolicy = DEFAULT_DEMAND_POLICY,
): ColdWaveResult {
  const { thresholdC, dropC, horizonHours } = policy.coldWave;
  const affected: (AffectedShelter & { hoursAhead: number; retrievedAt: string; freshness: ForecastFreshness })[] = [];

  for (const s of shelters) {
    if (s.freshness === "EXPIRED") continue;
    const usable = s.nights.filter((n) => n.status === "OK" && n.minTemperatureC !== null);
    const tonight = s.nights[0]?.status === "OK" ? s.nights[0] : undefined;
    const tonightMin = tonight?.minTemperatureC ?? null;
    let worst: (typeof affected)[number] | null = null;

    for (const night of usable) {
      if (night === tonight) continue;
      const min = night.minTemperatureC!;
      const startUtc = Date.parse(`${night.startLocal}:00Z`) - s.utcOffsetSeconds * 1000;
      const hoursAhead = Math.max(0, Math.round((startUtc - nowMs) / 3_600_000));
      if (hoursAhead > horizonHours || min > thresholdC) continue;
      const colderBand =
        tonightMin === null ||
        bandForTemperature(min, policy).severity > bandForTemperature(tonightMin, policy).severity;
      const bigDrop = tonightMin === null || tonightMin - min >= dropC;
      if (!colderBand && !bigDrop) continue;
      if (worst && worst.minTemperatureC <= min) continue;
      const calc = calculateShelterDemand({ occupancy: s.occupancy, existing: s.existing }, min, policy);
      // Blankets and jackets are not used up overnight, so the colder night's
      // requirement already includes tonight's: comparing it with stock on hand
      // plus inbound deliveries never counts tonight's demand twice.
      const additional = zeroCounts();
      for (const item of SUPPLY_ITEMS) {
        additional[item] = Math.max(0, calc.items[item].shortfall - Math.max(0, s.inbound?.[item] ?? 0));
      }
      worst = {
        shelterId: s.shelterId,
        periodKey: night.periodKey,
        nightStartLocal: night.startLocal,
        minTemperatureC: min,
        tonightMinC: tonightMin,
        additional,
        hoursAhead,
        retrievedAt: s.retrievedAt,
        freshness: s.freshness,
      };
    }
    if (worst) affected.push(worst);
  }

  if (affected.length === 0) {
    return { active: false, reason: "No meaningful temperature drop in the forecast window." };
  }

  const coldest = affected.reduce((a, b) => (b.minTemperatureC < a.minTemperatureC ? b : a));
  const projectedAdditional = zeroCounts();
  for (const a of affected) for (const item of SUPPLY_ITEMS) projectedAdditional[item] += a.additional[item];
  const projectedShortage = zeroCounts();
  for (const item of SUPPLY_ITEMS) {
    projectedShortage[item] = Math.max(0, projectedAdditional[item] - Math.max(0, availableForCampaign[item]));
  }
  const oldest = affected.reduce((a, b) => (Date.parse(b.retrievedAt) < Date.parse(a.retrievedAt) ? b : a));
  const worstFreshness = affected.reduce<ForecastFreshness>(
    (w, a) => (FRESHNESS_RANK[a.freshness] > FRESHNESS_RANK[w] ? a.freshness : w),
    "FRESH",
  );

  return {
    active: true,
    expectedMinC: coldest.minTemperatureC,
    expectedNightStartLocal: coldest.nightStartLocal,
    expectedPeriodKey: coldest.periodKey,
    hoursAhead: Math.min(...affected.map((a) => a.hoursAhead)),
    affected: affected
      .map(({ hoursAhead: _h, retrievedAt: _r, freshness: _f, ...rest }) => rest)
      .toSorted((a, b) => a.minTemperatureC - b.minTemperatureC),
    projectedAdditional,
    projectedShortage,
    suggestedCollection: { ...projectedShortage },
    oldestRetrievedAt: oldest.retrievedAt,
    worstFreshness,
  };
}
