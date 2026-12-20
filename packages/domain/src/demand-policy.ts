/**
 * Cold-wave demand policy.
 *
 * These are configurable operational assumptions agreed by the relief team,
 * not medical or universal safety standards. Every number here can be changed
 * without touching the engine, and every calculation records the policy
 * version it used.
 */

/** The two supplies the cold-wave engine plans for. */
export type SupplyItem = "BLANKET" | "JACKET";

export const SUPPLY_ITEMS: readonly SupplyItem[] = ["BLANKET", "JACKET"];

/** Inventory item types (as stocked at centres) that the engine's supply items map to. */
export const INVENTORY_ITEM_FOR_SUPPLY: Record<SupplyItem, string> = {
  BLANKET: "THERMAL_BLANKET",
  JACKET: "WINTER_COAT",
};

export function supplyItemFor(inventoryItem: string): SupplyItem | null {
  for (const item of SUPPLY_ITEMS) if (INVENTORY_ITEM_FOR_SUPPLY[item] === inventoryItem) return item;
  return null;
}

export type BandId = "mild" | "cold" | "severe";

export interface TemperatureBand {
  id: BandId;
  label: string;
  /**
   * Lower bound of the band in °C. The band applies when the night minimum is
   * above this value (or equal to it when `includesMin` is true). Use
   * `null` for the open-ended coldest band.
   */
  minC: number | null;
  includesMin: boolean;
  /** 0 = mild, higher = colder. Urgency rules compare against this. */
  severity: number;
  perPerson: Record<SupplyItem, number>;
}

export type UrgencyLevel = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";

export const URGENCY_ORDER: readonly UrgencyLevel[] = ["NORMAL", "ELEVATED", "HIGH", "CRITICAL"];

/**
 * An urgency rule matches when the band is at least `minBandSeverity` and the
 * uncovered shortfall is at least `minShortfallRatio` of the requirement.
 * Rules are checked from most to least urgent; the first match wins. A shelter
 * with no uncovered shortfall is always NORMAL, however cold the night.
 */
export interface UrgencyRule {
  level: Exclude<UrgencyLevel, "NORMAL">;
  minBandSeverity: number;
  minShortfallRatio: number;
}

export interface ForecastPolicy {
  /** Local hour the night window starts (inclusive). */
  nightStartHour: number;
  /** Local hour the night window ends (exclusive), on the following day. */
  nightEndHour: number;
  /** A forecast younger than this is fresh. */
  freshForMinutes: number;
  /** Older than this, a forecast is not used to create new suggestions. */
  expiresAfterMinutes: number;
  /** Share of night hours that must have a temperature value. */
  minHourCoverage: number;
}

export interface ColdWavePolicy {
  /** A night at or below this minimum is cold-wave territory. */
  thresholdC: number;
  /** ...or a drop of at least this much from tonight's minimum. */
  dropC: number;
  /** How far ahead to look. */
  horizonHours: number;
}

export interface DemandPolicy {
  version: string;
  /** Ordered warmest first. The last band must have `minC: null`. */
  bands: TemperatureBand[];
  urgencyRules: UrgencyRule[];
  forecast: ForecastPolicy;
  coldWave: ColdWavePolicy;
}

export const DEFAULT_DEMAND_POLICY: DemandPolicy = {
  version: "2026-12-policy-1",
  bands: [
    {
      id: "mild",
      label: "Above 15°C",
      minC: 15,
      includesMin: false,
      severity: 0,
      perPerson: { BLANKET: 1, JACKET: 0 },
    },
    {
      id: "cold",
      label: "8°C to 15°C",
      minC: 8,
      includesMin: true,
      severity: 1,
      perPerson: { BLANKET: 2, JACKET: 0 },
    },
    {
      id: "severe",
      label: "Below 8°C",
      minC: null,
      includesMin: false,
      severity: 2,
      perPerson: { BLANKET: 2, JACKET: 1 },
    },
  ],
  urgencyRules: [
    { level: "CRITICAL", minBandSeverity: 2, minShortfallRatio: 0.5 },
    { level: "HIGH", minBandSeverity: 2, minShortfallRatio: 0.2 },
    { level: "HIGH", minBandSeverity: 1, minShortfallRatio: 0.5 },
    { level: "ELEVATED", minBandSeverity: 0, minShortfallRatio: 0 },
  ],
  forecast: {
    nightStartHour: 18,
    nightEndHour: 8,
    freshForMinutes: 90,
    expiresAfterMinutes: 12 * 60,
    minHourCoverage: 0.5,
  },
  coldWave: {
    thresholdC: 8,
    dropC: 5,
    horizonHours: 72,
  },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown, min = -Infinity, max = Infinity): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isText = (v: unknown, max = 80): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/**
 * Structural check of an untrusted policy (an admin's request body or a stored
 * item): every field present with the right type and a sane range, so nothing
 * reaches the engine as NaN or undefined.
 */
function policyShapeProblems(raw: unknown): string[] {
  if (!isObj(raw)) return ["policy must be an object."];
  const p: string[] = [];
  if (!isText(raw.version, 64)) p.push("version must be a non-empty string.");
  if (!Array.isArray(raw.bands) || raw.bands.length === 0 || raw.bands.length > 10) {
    p.push("bands must be a list of 1 to 10 bands.");
  } else {
    raw.bands.forEach((b: unknown, i) => {
      const ok =
        isObj(b) &&
        ["mild", "cold", "severe"].includes(String(b.id)) &&
        isText(b.label) &&
        (b.minC === null || isNum(b.minC, -60, 60)) &&
        typeof b.includesMin === "boolean" &&
        isNum(b.severity, 0, 10) &&
        isObj(b.perPerson) &&
        SUPPLY_ITEMS.every((item) => isNum((b.perPerson as Record<string, unknown>)[item], 0, 20));
      if (!ok) p.push(`Band ${i + 1} is malformed.`);
    });
  }
  if (!Array.isArray(raw.urgencyRules) || raw.urgencyRules.length > 10) {
    p.push("urgencyRules must be a list of at most 10 rules.");
  } else {
    raw.urgencyRules.forEach((r: unknown, i) => {
      const ok =
        isObj(r) &&
        ["ELEVATED", "HIGH", "CRITICAL"].includes(String(r.level)) &&
        isNum(r.minBandSeverity, 0, 10) &&
        isNum(r.minShortfallRatio, 0, 1);
      if (!ok) p.push(`Urgency rule ${i + 1} is malformed.`);
    });
  }
  const f = raw.forecast;
  if (
    !isObj(f) ||
    !Number.isInteger(f.nightStartHour) ||
    !Number.isInteger(f.nightEndHour) ||
    !isNum(f.freshForMinutes, 1, 24 * 60) ||
    !isNum(f.expiresAfterMinutes, 1, 7 * 24 * 60) ||
    !isNum(f.minHourCoverage, 0, 1)
  ) {
    p.push("forecast settings are malformed.");
  }
  const c = raw.coldWave;
  if (!isObj(c) || !isNum(c.thresholdC, -60, 60) || !isNum(c.dropC, 0, 60) || !isNum(c.horizonHours, 1, 7 * 24)) {
    p.push("coldWave settings are malformed.");
  }
  return p;
}

/** Returns a list of problems; an empty list means the policy is usable. Accepts untrusted input. */
export function validatePolicy(input: unknown): string[] {
  const shape = policyShapeProblems(input);
  if (shape.length) return shape;
  const policy = input as DemandPolicy;
  const problems: string[] = [];
  if (policy.bands.length === 0) problems.push("At least one temperature band is required.");
  const last = policy.bands.at(-1);
  if (last && last.minC !== null) problems.push("The coldest band must be open-ended (minC: null).");
  for (let i = 0; i < policy.bands.length; i++) {
    const band = policy.bands[i]!;
    if (i < policy.bands.length - 1 && band.minC === null) {
      problems.push(`Band "${band.id}" is open-ended but is not the last band.`);
    }
    const next = policy.bands[i + 1];
    if (band.minC !== null && next?.minC !== null && next?.minC !== undefined && next.minC >= band.minC) {
      problems.push(`Bands must be ordered warmest first ("${band.id}" before "${next.id}").`);
    }
    for (const item of Object.keys(band.perPerson) as SupplyItem[]) {
      const n = band.perPerson[item];
      if (!Number.isFinite(n) || n < 0) problems.push(`Band "${band.id}" has an invalid ${item} target.`);
    }
  }
  const f = policy.forecast;
  if (f.nightStartHour < 0 || f.nightStartHour > 23 || f.nightEndHour < 0 || f.nightEndHour > 23) {
    problems.push("Night window hours must be between 0 and 23.");
  }
  if (f.freshForMinutes <= 0 || f.expiresAfterMinutes < f.freshForMinutes) {
    problems.push("Forecast freshness limits are inconsistent.");
  }
  return problems;
}

/** The band a night minimum falls in. */
export function bandForTemperature(minTemperatureC: number, policy: DemandPolicy = DEFAULT_DEMAND_POLICY) {
  for (const band of policy.bands) {
    if (band.minC === null) return band;
    if (band.includesMin ? minTemperatureC >= band.minC : minTemperatureC > band.minC) return band;
  }
  // validatePolicy guarantees an open-ended last band; fall back to it defensively.
  return policy.bands.at(-1)!;
}
