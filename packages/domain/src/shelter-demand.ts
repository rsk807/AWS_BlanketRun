import {
  DEFAULT_DEMAND_POLICY,
  SUPPLY_ITEMS,
  URGENCY_ORDER,
  bandForTemperature,
  type BandId,
  type DemandPolicy,
  type SupplyItem,
  type UrgencyLevel,
} from "./demand-policy";

export type ItemCounts = Record<SupplyItem, number>;

export const zeroCounts = (): ItemCounts => ({ BLANKET: 0, JACKET: 0 });

export interface ShelterDemandInput {
  occupancy: number;
  /** Stock the shelter already holds (last verified count). */
  existing: ItemCounts;
}

export interface ItemRequirement {
  targetPerPerson: number;
  /** occupancy × target */
  required: number;
  existing: number;
  /** max(0, required − existing): the suggested additional requirement. */
  shortfall: number;
}

export interface DemandCalculation {
  policyVersion: string;
  band: BandId;
  bandLabel: string;
  bandSeverity: number;
  nightMinC: number;
  occupancy: number;
  items: Record<SupplyItem, ItemRequirement>;
}

function nonNegativeInt(n: number) {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * requiredX  = occupancy × targetPerPerson(band)
 * shortfallX = max(0, requiredX − existingX)
 */
export function calculateShelterDemand(
  input: ShelterDemandInput,
  nightMinC: number,
  policy: DemandPolicy = DEFAULT_DEMAND_POLICY,
): DemandCalculation {
  const band = bandForTemperature(nightMinC, policy);
  const occupancy = nonNegativeInt(input.occupancy);
  const items = {} as Record<SupplyItem, ItemRequirement>;
  for (const item of SUPPLY_ITEMS) {
    const target = band.perPerson[item];
    const required = Math.ceil(occupancy * target);
    const existing = nonNegativeInt(input.existing[item]);
    items[item] = { targetPerPerson: target, required, existing, shortfall: Math.max(0, required - existing) };
  }
  return {
    policyVersion: policy.version,
    band: band.id,
    bandLabel: band.label,
    bandSeverity: band.severity,
    nightMinC,
    occupancy,
    items,
  };
}

/**
 * Urgency from the forecast band and the shortfall that nothing covers yet.
 *
 * `covered` is stock already on its way (reserved or collected for this
 * shelter). A cold night alone never makes a shelter urgent: if its stock and
 * inbound deliveries cover the requirement, it is NORMAL.
 */
export function assessUrgency(
  calc: DemandCalculation,
  covered: ItemCounts = zeroCounts(),
  policy: DemandPolicy = DEFAULT_DEMAND_POLICY,
): { level: UrgencyLevel; uncovered: ItemCounts; shortfallRatio: number } {
  const uncovered = zeroCounts();
  let worstRatio = 0;
  for (const item of SUPPLY_ITEMS) {
    const req = calc.items[item];
    uncovered[item] = Math.max(0, req.shortfall - nonNegativeInt(covered[item]));
    if (req.required > 0) worstRatio = Math.max(worstRatio, uncovered[item] / req.required);
  }
  const anyUncovered = SUPPLY_ITEMS.some((i) => uncovered[i] > 0);
  if (!anyUncovered) return { level: "NORMAL", uncovered, shortfallRatio: 0 };
  for (const rule of policy.urgencyRules) {
    if (calc.bandSeverity >= rule.minBandSeverity && worstRatio >= rule.minShortfallRatio) {
      return { level: rule.level, uncovered, shortfallRatio: worstRatio };
    }
  }
  return { level: "ELEVATED", uncovered, shortfallRatio: worstRatio };
}

export function compareUrgency(a: UrgencyLevel, b: UrgencyLevel) {
  return URGENCY_ORDER.indexOf(b) - URGENCY_ORDER.indexOf(a);
}
