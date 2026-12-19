import type { Shelter, ShelterDemand, ShelterUrgency } from "@/types/domain";

/**
 * Shelter urgency is derived from live data, never stored, so every marker,
 * badge and alert follows the stock and occupancy it describes. When a
 * delivery closes a shortage the status (and any warning marker) updates.
 *
 * Rules:
 *   CRITICAL  nearly full (>= 85% of beds) and at least 25% short of thermal
 *             blankets, the life-safety item for a night in a winter shelter
 *   HIGH      any supply at least 40% short
 *   MEDIUM    any supply still short
 *   LOW       every request met
 */
export const URGENCY_RULES = {
  criticalOccupancy: 0.85,
  criticalBlanketShortfall: 0.25,
  highShortfall: 0.4,
} as const;

export function shortfall(demand: ShelterDemand) {
  return Math.max(0, demand.requestedQty - demand.fulfilledQty);
}

export function shortfallRatio(demand: ShelterDemand) {
  return demand.requestedQty > 0 ? shortfall(demand) / demand.requestedQty : 0;
}

export function demandUrgency(demand: ShelterDemand): ShelterUrgency {
  const r = shortfallRatio(demand);
  if (r >= URGENCY_RULES.highShortfall) return "HIGH";
  if (r > 0) return "MEDIUM";
  return "LOW";
}

const FROM_ENGINE: Record<NonNullable<Shelter["demandSignal"]>["urgency"], ShelterUrgency> = {
  NORMAL: "LOW",
  ELEVATED: "MEDIUM",
  HIGH: "HIGH",
  CRITICAL: "CRITICAL",
};

/**
 * With a forecast, urgency is the cold-wave engine's: tonight's band and the
 * recommended stock nothing covers yet. Without one, it falls back to the
 * approved requests below.
 */
export function shelterUrgency(shelter: Shelter): ShelterUrgency {
  if (shelter.demandSignal) return FROM_ENGINE[shelter.demandSignal.urgency];
  const occupancy = shelter.capacity ? shelter.occupancy / shelter.capacity : 0;
  const blankets = shelter.demands.find((d) => d.itemType === "THERMAL_BLANKET");
  if (
    occupancy >= URGENCY_RULES.criticalOccupancy &&
    blankets &&
    shortfallRatio(blankets) >= URGENCY_RULES.criticalBlanketShortfall
  ) {
    return "CRITICAL";
  }
  const worst = Math.max(0, ...shelter.demands.map(shortfallRatio));
  if (worst >= URGENCY_RULES.highShortfall) return "HIGH";
  if (worst > 0) return "MEDIUM";
  return "LOW";
}

/** "38 of 40 beds", or "38 people tonight" when the shelter's capacity isn't recorded. */
export function bedsText(shelter: Pick<Shelter, "occupancy" | "capacity">): string {
  return shelter.capacity === null
    ? `${shelter.occupancy} people tonight`
    : `${shelter.occupancy} of ${shelter.capacity} beds`;
}

/** Plain-language reason for the current status, shown next to warnings. */
export function urgencyReason(shelter: Shelter): string {
  const signal = shelter.demandSignal;
  if (signal) {
    const night = `Tonight ${signal.nightMinC.toFixed(1)}°C (${signal.bandLabel})`;
    if (!signal.uncovered) return night;
    const gaps = [
      signal.uncovered.BLANKET > 0 ? `${signal.uncovered.BLANKET} blankets` : null,
      signal.uncovered.JACKET > 0 ? `${signal.uncovered.JACKET} jackets` : null,
    ].filter(Boolean);
    return gaps.length
      ? `${night}: ${gaps.join(" and ")} not yet covered`
      : `${night}: stock and deliveries cover the need`;
  }
  const level = shelterUrgency(shelter);
  const blankets = shelter.demands.find((d) => d.itemType === "THERMAL_BLANKET");
  if (level === "CRITICAL" && blankets) {
    return `${bedsText(shelter)} and ${shortfall(blankets)} thermal blankets short`;
  }
  const open = shelter.demands.filter((d) => shortfall(d) > 0);
  if (open.length === 0) return "All requested supplies received";
  return open.map((d) => `${shortfall(d)} ${d.label.toLowerCase()} short`).join(", ");
}

const RANK: Record<ShelterUrgency, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
export function byUrgency(a: Shelter, b: Shelter) {
  return RANK[shelterUrgency(a)] - RANK[shelterUrgency(b)];
}
