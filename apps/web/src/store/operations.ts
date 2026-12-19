import {
  INVENTORY_ITEM_FOR_SUPPLY,
  SUPPLY_ITEMS,
  checkVehicleCapacity,
  claimStock,
  collectReservation,
  decideNeed,
  deliverReservation,
  expiredHolds,
  outstandingForItem,
  recordNeedDelivery,
  reduceHold,
  releaseHold,
  runShelterEngine,
  supplyItemFor,
  zeroCounts,
  type ClaimRequest,
  type ClaimResult,
  type DemandChangePlan,
  type ForecastSnapshot,
  type ItemCounts,
  type NeedRecord,
  type Reservation,
  type StockLine,
  type SupplyItem,
} from "@blanketrun/domain";

import { VEHICLES } from "@/data/initial-village";

import type { DonationCentre, InventoryItem, ItemType, Shelter, ShelterDemand } from "@/types/domain";

/**
 * Pure state transitions for the operational workflow (sample mode). The
 * store calls these; each returns new objects and never mutates its inputs.
 * The rules themselves live in @blanketrun/domain.
 */

export const ITEM_TYPE_LABEL: Record<ItemType, string> = {
  THERMAL_BLANKET: "Thermal Blankets",
  WINTER_COAT: "Insulated Coats",
  SLEEPING_BAG: "Sub-Zero Sleeping Bags",
};

export const SUPPLY_LABEL: Record<SupplyItem, { one: string; many: string }> = {
  BLANKET: { one: "blanket", many: "blankets" },
  JACKET: { one: "jacket", many: "jackets" },
};

export interface RouteChange {
  id: string;
  shelterId: string;
  item: SupplyItem;
  fromApproved: number;
  toApproved: number;
  plan: DemandChangePlan;
  status: "PROPOSED" | "CONFIRMED" | "DISMISSED";
  createdAt: number;
  decidedAt?: number;
}

export interface VolunteerNotice {
  id: string;
  volunteerId: string;
  at: number;
  kind: "DIVERSION" | "RETURN" | "HOLD_REDUCED" | "HOLD_EXPIRED";
  message: string;
  reservationId?: string;
  acknowledged: boolean;
}

/* ------------------------------------------------------------------------ */
/* Stock lines                                                               */
/* ------------------------------------------------------------------------ */

export function toLine(centreId: string, inv: InventoryItem): StockLine {
  return {
    centreId,
    item: inv.itemType,
    available: inv.availableQty,
    held: inv.reservedQty,
    collected: inv.collectedQty,
    delivered: inv.deliveredQty,
    version: inv.version,
  };
}

function fromLine(inv: InventoryItem, line: StockLine): InventoryItem {
  return {
    ...inv,
    availableQty: line.available,
    reservedQty: line.held,
    collectedQty: line.collected,
    deliveredQty: line.delivered,
    version: line.version,
  };
}

export function findLine(centres: DonationCentre[], centreId: string, item: string) {
  const inv = centres.find((c) => c.id === centreId)?.inventory.find((i) => i.itemType === item);
  return inv ? toLine(centreId, inv) : undefined;
}

export function writeLine(centres: DonationCentre[], line: StockLine): DonationCentre[] {
  return centres.map((c) =>
    c.id !== line.centreId
      ? c
      : { ...c, inventory: c.inventory.map((i) => (i.itemType === line.item ? fromLine(i, line) : i)) },
  );
}

/* ------------------------------------------------------------------------ */
/* Inbound and demand rows                                                   */
/* ------------------------------------------------------------------------ */

/** Stock reserved or on the road per shelter, in engine supply items. */
export function inboundByShelter(reservations: readonly Reservation[]): Record<string, ItemCounts> {
  const out: Record<string, ItemCounts> = {};
  for (const r of reservations) {
    if (r.status !== "HELD" && r.status !== "COLLECTED") continue;
    const supply = supplyItemFor(r.item);
    if (!supply) continue;
    out[r.shelterId] ??= zeroCounts();
    out[r.shelterId]![supply] += r.quantity;
  }
  return out;
}

/** Approved blanket and jacket rows come from the need record; other items are kept. */
export function syncDemands(shelter: Shelter, need: NeedRecord | undefined, inbound?: ItemCounts): Shelter {
  const managed = new Set(SUPPLY_ITEMS.map((i) => INVENTORY_ITEM_FOR_SUPPLY[i]));
  const kept = shelter.demands.filter((d) => !managed.has(d.itemType));
  if (!need) return { ...shelter, demands: kept, demandSignal: undefined };
  const rows: ShelterDemand[] = [];
  for (const item of SUPPLY_ITEMS) {
    const n = need.items[item];
    if (n.status === "PENDING_REVIEW" || n.status === "REJECTED" || !n.approved) continue;
    const itemType = INVENTORY_ITEM_FOR_SUPPLY[item] as ItemType;
    rows.push({
      id: `need-${shelter.id}-${item}`,
      itemType,
      label: ITEM_TYPE_LABEL[itemType],
      requestedQty: n.approved,
      fulfilledQty: Math.min(n.approved, n.deliveredAgainstApproval),
    });
  }
  const covered = inbound ?? zeroCounts();
  return {
    ...shelter,
    demands: [...rows, ...kept],
    demandSignal: {
      urgency: need.urgency,
      nightMinC: need.forecast.minTemperatureC,
      bandLabel: need.bandLabel,
      uncovered: {
        BLANKET: Math.max(0, need.items.BLANKET.suggested - covered.BLANKET),
        JACKET: Math.max(0, need.items.JACKET.suggested - covered.JACKET),
      },
    },
  };
}

/** Recomputes one shelter's need from its stored forecast. Never overwrites a decision. */
export function recalculate(
  shelter: Shelter,
  snapshot: ForecastSnapshot | undefined,
  previous: NeedRecord | undefined,
  inbound: ItemCounts | undefined,
  nowMs: number,
): NeedRecord | undefined {
  if (!snapshot) return previous;
  const result = runShelterEngine({
    shelterId: shelter.id,
    occupancy: shelter.occupancy,
    existing: shelter.stock,
    inbound: inbound ?? zeroCounts(),
    snapshot,
    previous: previous ?? null,
    nowMs,
  });
  if (result.kind === "skipped") return previous;
  return result.record;
}

/* ------------------------------------------------------------------------ */
/* Reservations                                                              */
/* ------------------------------------------------------------------------ */

let idCounter = 0;
export const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(++idCounter).toString(36)}`;

export function claim(
  centres: DonationCentre[],
  reservations: Reservation[],
  req: ClaimRequest,
  nowMs: number,
): { result: ClaimResult; centres: DonationCentre[]; reservations: Reservation[] } {
  const line = findLine(centres, req.centreId, req.item);
  const result = claimStock(line, reservations, req, nowMs, () => nextId("res"));
  if (result.kind !== "reserved") return { result, centres, reservations };
  // All-or-nothing, as a transactional backend would be: stock and van space are
  // both checked, and nothing is written unless both pass.
  const vehicle = req.vehicleId ? VEHICLES.find((v) => v.id === req.vehicleId) : undefined;
  if (vehicle) {
    const cap = checkVehicleCapacity(
      { vehicleId: vehicle.id, capacitySlots: vehicle.capacitySlots },
      reservations,
      req.item,
      req.quantity,
    );
    if (!cap.ok) {
      return {
        result: {
          kind: "invalid",
          status: 400,
          reason: `${vehicle.label} has ${cap.capacity - cap.used} of ${cap.capacity} slots free; this load needs ${cap.needed}.`,
        },
        centres,
        reservations,
      };
    }
  }
  return { result, centres: writeLine(centres, result.line), reservations: [result.reservation, ...reservations] };
}

export function replaceReservation(reservations: Reservation[], next: Reservation) {
  return reservations.map((r) => (r.id === next.id ? next : r));
}

/** Releases every expired hold exactly once. */
export function sweep(centres: DonationCentre[], reservations: Reservation[], nowMs: number) {
  let nextCentres = centres;
  let nextReservations = reservations;
  const released: Reservation[] = [];
  for (const r of expiredHolds(reservations, nowMs)) {
    const line = findLine(nextCentres, r.centreId, r.item);
    if (!line) continue;
    const out = releaseHold(line, r, "EXPIRED", nowMs);
    if (!out) continue;
    nextCentres = writeLine(nextCentres, out.line);
    nextReservations = replaceReservation(nextReservations, out.reservation);
    released.push(out.reservation);
  }
  return { centres: nextCentres, reservations: nextReservations, released };
}

export { collectReservation, deliverReservation, decideNeed, recordNeedDelivery, reduceHold, outstandingForItem };
