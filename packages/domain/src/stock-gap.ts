import { SUPPLY_ITEMS, type SupplyItem } from "./demand-policy";
import { outstandingForItem, type NeedRecord } from "./need-record";

import type { ItemCounts } from "./shelter-demand";

export interface CentreStockInput {
  centreId: string;
  /** Free to claim. Never includes held stock. */
  available: ItemCounts;
  /** Held by active reservations, not yet collected. */
  held: ItemCounts;
}

/** Stock already allocated to a shelter: reserved at a centre or collected and on the road. */
export interface InboundAllocation {
  shelterId: string;
  item: SupplyItem;
  quantity: number;
}

export interface ItemGap {
  /** Σ occupancy × target. */
  totalRequirement: number;
  /** Σ shelter stock on hand. */
  existingShelterStock: number;
  /** Σ max(0, required − existing): what the engine recommends sending. */
  suggestedAdditional: number;
  /** Σ approved − delivered since approval, for decided items. */
  approvedOutstanding: number;
  /** Σ suggestions still waiting for the shelter's review. */
  pendingSuggestions: number;
  /** Inbound stock counted against a shelter's outstanding demand (capped per shelter). */
  reservedForDelivery: number;
  /** Inbound stock beyond what its shelter still needs (candidate for redistribution). */
  inboundExcess: number;
  centreAvailable: number;
  centreHeld: number;
  /** Approved demand nothing covers yet. */
  uncoveredApproved: number;
  /** Approved plus pending demand nothing covers yet. */
  uncoveredIncludingPending: number;
  /** centreAvailable − uncoveredApproved. Negative is a shortage. */
  balanceApproved: number;
  /** centreAvailable − uncoveredIncludingPending. Negative is a shortage. */
  balanceIncludingPending: number;
}

export type SupplyGap = Record<SupplyItem, ItemGap>;

/**
 * Global demand against available supply.
 *
 * Shelter stock is subtracted once, inside each suggestion (required −
 * existing); it is never subtracted again here. Held and collected stock is
 * not available: it only covers the shelter it is allocated to, and any
 * excess is reported separately instead of silently offsetting another
 * shelter's need.
 *
 *   uncovered_s = max(0, outstanding_s − inbound_s)       per shelter
 *   balance     = Σ centre available − Σ uncovered_s
 */
export function computeSupplyGap(
  needs: NeedRecord[],
  centres: CentreStockInput[],
  inbound: InboundAllocation[],
): SupplyGap {
  const gap = {} as SupplyGap;
  for (const item of SUPPLY_ITEMS) {
    const inboundByShelter = new Map<string, number>();
    for (const a of inbound) {
      if (a.item !== item || a.quantity <= 0) continue;
      inboundByShelter.set(a.shelterId, (inboundByShelter.get(a.shelterId) ?? 0) + a.quantity);
    }

    let totalRequirement = 0;
    let existingShelterStock = 0;
    let suggestedAdditional = 0;
    let approvedOutstanding = 0;
    let pendingSuggestions = 0;
    let reservedForDelivery = 0;
    let uncoveredApproved = 0;
    let uncoveredIncludingPending = 0;

    for (const need of needs) {
      const n = need.items[item];
      const out = outstandingForItem(n);
      const inb = inboundByShelter.get(need.shelterId) ?? 0;
      totalRequirement += n.required;
      existingShelterStock += n.existing;
      suggestedAdditional += n.suggested;
      approvedOutstanding += out.approved;
      pendingSuggestions += out.pending;
      const demand = out.approved + out.pending;
      reservedForDelivery += Math.min(inb, demand);
      uncoveredApproved += Math.max(0, out.approved - inb);
      uncoveredIncludingPending += Math.max(0, demand - inb);
    }

    let totalInbound = 0;
    for (const [, qty] of inboundByShelter) totalInbound += qty;
    // Inbound to shelters without a need record still counts as allocated, not free.
    const inboundExcess = totalInbound - reservedForDelivery;

    const centreAvailable = centres.reduce((n, c) => n + Math.max(0, c.available[item]), 0);
    const centreHeld = centres.reduce((n, c) => n + Math.max(0, c.held[item]), 0);

    gap[item] = {
      totalRequirement,
      existingShelterStock,
      suggestedAdditional,
      approvedOutstanding,
      pendingSuggestions,
      reservedForDelivery,
      inboundExcess: Math.max(0, inboundExcess),
      centreAvailable,
      centreHeld,
      uncoveredApproved,
      uncoveredIncludingPending,
      balanceApproved: centreAvailable - uncoveredApproved,
      balanceIncludingPending: centreAvailable - uncoveredIncludingPending,
    };
  }
  return gap;
}
