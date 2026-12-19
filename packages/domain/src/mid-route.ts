import type { Reservation } from "./reservations";

/**
 * When a shelter lowers its requirement while stock is already allocated to
 * it, work out what to do with the surplus. This only proposes; an
 * authorised coordinator must confirm before any active route changes, and
 * the volunteer is notified when it does.
 *
 * Order of preference:
 *   1. Reduce holds that have not been collected yet. Stock goes straight back
 *      to the centre's available pool and no vehicle changes course.
 *   2. For stock already on the road, offer the nearest shelters that still
 *      have uncovered demand for the same item.
 *   3. Otherwise the surplus returns to its centre.
 */

export interface DiversionCandidate {
  shelterId: string;
  name: string;
  /** Demand for this item that nothing covers yet. */
  uncovered: number;
  /** Distance from the original destination (road distance if known). */
  distanceKm: number;
}

export interface HoldAdjustment {
  reservationId: string;
  fromQuantity: number;
  toQuantity: number;
}

export interface DiversionOption {
  reservationId: string;
  vehicleId?: string;
  toShelterId: string;
  toShelterName: string;
  quantity: number;
  distanceKm: number;
}

export interface DemandChangePlan {
  shelterId: string;
  item: string;
  previousOutstanding: number;
  newOutstanding: number;
  allocated: number;
  surplus: number;
  holdAdjustments: HoldAdjustment[];
  diversions: DiversionOption[];
  /** Units still surplus after holds and diversions: they return to the centre. */
  returnToCentre: { reservationId: string; quantity: number }[];
  requiresAuthorisation: boolean;
  /** Volunteers whose assignment changes if the plan is confirmed. */
  notifyVolunteers: string[];
}

export function planDemandChange(input: {
  shelterId: string;
  item: string;
  previousOutstanding: number;
  newOutstanding: number;
  /** Active reservations (HELD or COLLECTED) for this shelter and item. */
  allocations: readonly Reservation[];
  candidates: readonly DiversionCandidate[];
}): DemandChangePlan {
  const active = input.allocations.filter(
    (r) =>
      r.shelterId === input.shelterId && r.item === input.item && (r.status === "HELD" || r.status === "COLLECTED"),
  );
  const allocated = active.reduce((n, r) => n + r.quantity, 0);
  const newOutstanding = Math.max(0, Math.floor(input.newOutstanding));
  let surplus = Math.max(0, allocated - newOutstanding);
  const plan: DemandChangePlan = {
    shelterId: input.shelterId,
    item: input.item,
    previousOutstanding: input.previousOutstanding,
    newOutstanding,
    allocated,
    surplus,
    holdAdjustments: [],
    diversions: [],
    returnToCentre: [],
    requiresAuthorisation: false,
    notifyVolunteers: [],
  };
  if (surplus === 0) return plan;

  // 1. Not yet collected: shrink the largest holds first.
  for (const r of active.filter((a) => a.status === "HELD").toSorted((a, b) => b.quantity - a.quantity)) {
    if (surplus === 0) break;
    const cut = Math.min(surplus, r.quantity);
    plan.holdAdjustments.push({ reservationId: r.id, fromQuantity: r.quantity, toQuantity: r.quantity - cut });
    plan.notifyVolunteers.push(r.volunteerId);
    surplus -= cut;
  }

  // 2. On the road: offer nearby shelters that still need this item.
  const remainingNeed = new Map(input.candidates.map((c) => [c.shelterId, Math.max(0, c.uncovered)]));
  const nearest = input.candidates
    .filter((c) => c.shelterId !== input.shelterId && c.uncovered > 0)
    .toSorted((a, b) => a.distanceKm - b.distanceKm);
  for (const r of active.filter((a) => a.status === "COLLECTED").toSorted((a, b) => b.quantity - a.quantity)) {
    if (surplus === 0) break;
    let onBoardSurplus = Math.min(surplus, r.quantity);
    for (const c of nearest) {
      if (onBoardSurplus === 0) break;
      const need = remainingNeed.get(c.shelterId) ?? 0;
      if (need === 0) continue;
      const qty = Math.min(need, onBoardSurplus);
      plan.diversions.push({
        reservationId: r.id,
        vehicleId: r.vehicleId,
        toShelterId: c.shelterId,
        toShelterName: c.name,
        quantity: qty,
        distanceKm: c.distanceKm,
      });
      remainingNeed.set(c.shelterId, need - qty);
      onBoardSurplus -= qty;
      surplus -= qty;
    }
    if (onBoardSurplus > 0) {
      plan.returnToCentre.push({ reservationId: r.id, quantity: onBoardSurplus });
      surplus -= onBoardSurplus;
    }
    plan.notifyVolunteers.push(r.volunteerId);
  }

  plan.requiresAuthorisation = plan.diversions.length > 0 || plan.returnToCentre.length > 0;
  plan.notifyVolunteers = [...new Set(plan.notifyVolunteers)];
  return plan;
}
