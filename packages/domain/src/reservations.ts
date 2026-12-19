/**
 * Reservation lifecycle, as pure functions.
 *
 *   HELD ──collect──▶ COLLECTED ──handover (PIN)──▶ DELIVERED
 *     │
 *     ├─ expires (15 min) ─▶ RELEASED   stock returns to available, once
 *     └─ cancel ───────────▶ CANCELLED  stock returns to available, once
 *
 * A future backend should enforce the same rules with conditional writes.
 * The browser's sample mode uses these functions directly: a claim either
 * reserves stock or is rejected,
 * never half-applied, and a release can only happen while the hold is HELD.
 */

export const HOLD_MINUTES = 15;

export type ReservationStatus = "HELD" | "COLLECTED" | "DELIVERED" | "RELEASED" | "CANCELLED";

export interface StockLine {
  centreId: string;
  item: string;
  available: number;
  held: number;
  /** Collected from the centre, on the road. */
  collected: number;
  /** Handed over at shelters. */
  delivered: number;
  version: number;
}

export interface Reservation {
  id: string;
  /** Client-generated idempotency key. */
  requestId: string;
  centreId: string;
  item: string;
  quantity: number;
  volunteerId: string;
  shelterId: string;
  vehicleId?: string;
  status: ReservationStatus;
  heldAt: number;
  expiresAt: number;
  collectedAt?: number;
  deliveredAt?: number;
  releasedAt?: number;
  releaseReason?: "EXPIRED" | "CANCELLED" | "ADJUSTED";
}

export interface ClaimRequest {
  requestId: string;
  centreId: string;
  item: string;
  quantity: number;
  volunteerId: string;
  shelterId: string;
  vehicleId?: string;
}

export type ClaimResult =
  | { kind: "reserved"; status: 201; reservation: Reservation; line: StockLine }
  | { kind: "duplicate"; status: 200; reservation: Reservation }
  | { kind: "conflict"; status: 409; reason: "INSUFFICIENT_STOCK"; available: number }
  | { kind: "invalid"; status: 400; reason: string };

export function validateClaim(req: ClaimRequest): string | null {
  if (!req.requestId || req.requestId.length > 64) return "A request id (max 64 characters) is required.";
  if (!Number.isInteger(req.quantity) || req.quantity <= 0) return "Quantity must be a positive whole number.";
  if (req.quantity > 500) return "Quantity is larger than any single pickup allowed (500).";
  if (!req.centreId || !req.item || !req.volunteerId || !req.shelterId)
    return "Centre, item, volunteer and shelter are required.";
  return null;
}

/**
 * Same semantics as the TransactWriteItems claim:
 *   condition 1  stock.available >= quantity
 *   condition 2  no reservation with this requestId exists
 * A duplicate request returns the original reservation instead of a second one.
 */
export function claimStock(
  line: StockLine | undefined,
  reservations: readonly Reservation[],
  req: ClaimRequest,
  nowMs: number,
  makeId: () => string,
): ClaimResult {
  const invalid = validateClaim(req);
  if (invalid) return { kind: "invalid", status: 400, reason: invalid };
  const existing = reservations.find((r) => r.requestId === req.requestId);
  if (existing) return { kind: "duplicate", status: 200, reservation: existing };
  if (!line || line.centreId !== req.centreId || line.item !== req.item) {
    return { kind: "invalid", status: 400, reason: "That centre does not stock this item." };
  }
  if (line.available < req.quantity) {
    return { kind: "conflict", status: 409, reason: "INSUFFICIENT_STOCK", available: line.available };
  }
  const reservation: Reservation = {
    id: makeId(),
    requestId: req.requestId,
    centreId: req.centreId,
    item: req.item,
    quantity: req.quantity,
    volunteerId: req.volunteerId,
    shelterId: req.shelterId,
    vehicleId: req.vehicleId,
    status: "HELD",
    heldAt: nowMs,
    expiresAt: nowMs + HOLD_MINUTES * 60_000,
  };
  return {
    kind: "reserved",
    status: 201,
    reservation,
    line: {
      ...line,
      available: line.available - req.quantity,
      held: line.held + req.quantity,
      version: line.version + 1,
    },
  };
}

export class TransitionError extends Error {
  override name = "TransitionError";
  constructor(
    message: string,
    readonly code: "NOT_HELD" | "HOLD_EXPIRED" | "NOT_COLLECTED" | "PIN_MISMATCH" | "INVALID_QUANTITY",
  ) {
    super(message);
  }
}

/**
 * Releases a HELD reservation (expiry or cancellation). Returns null if it is
 * no longer HELD, which is what makes the release happen exactly once even
 * if the sweeper and a cancel race.
 */
export function releaseHold(
  line: StockLine,
  reservation: Reservation,
  reason: "EXPIRED" | "CANCELLED",
  nowMs: number,
): { line: StockLine; reservation: Reservation } | null {
  if (reservation.status !== "HELD") return null;
  if (reason === "EXPIRED" && reservation.expiresAt > nowMs) return null;
  return {
    line: {
      ...line,
      available: line.available + reservation.quantity,
      held: Math.max(0, line.held - reservation.quantity),
      version: line.version + 1,
    },
    reservation: {
      ...reservation,
      status: reason === "EXPIRED" ? "RELEASED" : "CANCELLED",
      releasedAt: nowMs,
      releaseReason: reason,
    },
  };
}

/** Holds past their expiry that the sweeper should release. */
export function expiredHolds(reservations: readonly Reservation[], nowMs: number) {
  return reservations.filter((r) => r.status === "HELD" && r.expiresAt <= nowMs);
}

/** Volunteer picked the stock up. An expired hold must be claimed again. */
export function collectReservation(line: StockLine, reservation: Reservation, nowMs: number) {
  if (reservation.status !== "HELD") throw new TransitionError("Only held stock can be collected.", "NOT_HELD");
  if (reservation.expiresAt <= nowMs) {
    throw new TransitionError("This hold has expired. Claim the stock again.", "HOLD_EXPIRED");
  }
  return {
    line: {
      ...line,
      held: Math.max(0, line.held - reservation.quantity),
      collected: line.collected + reservation.quantity,
      version: line.version + 1,
    },
    reservation: { ...reservation, status: "COLLECTED" as const, collectedAt: nowMs },
  };
}

/** Constant-time comparison for short handover codes. */
export function handoverCodeMatches(expected: string, given: string) {
  const a = expected.trim();
  const b = given.trim();
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0 && a.length > 0;
}

/** Shelter confirms the handover with its PIN. */
export function deliverReservation(
  line: StockLine,
  reservation: Reservation,
  expectedPin: string,
  givenPin: string,
  nowMs: number,
) {
  if (reservation.status !== "COLLECTED") {
    throw new TransitionError("Only collected stock can be handed over.", "NOT_COLLECTED");
  }
  if (!handoverCodeMatches(expectedPin, givenPin)) {
    throw new TransitionError("The shelter handover PIN does not match.", "PIN_MISMATCH");
  }
  return {
    line: {
      ...line,
      collected: Math.max(0, line.collected - reservation.quantity),
      delivered: line.delivered + reservation.quantity,
      version: line.version + 1,
    },
    reservation: { ...reservation, status: "DELIVERED" as const, deliveredAt: nowMs },
  };
}

/** Gives part of a HELD reservation back to available stock (demand went down before pickup). */
export function reduceHold(line: StockLine, reservation: Reservation, newQuantity: number) {
  if (reservation.status !== "HELD") throw new TransitionError("Only held stock can be reduced.", "NOT_HELD");
  if (!Number.isInteger(newQuantity) || newQuantity < 0 || newQuantity > reservation.quantity) {
    throw new TransitionError("New quantity must be between 0 and the held quantity.", "INVALID_QUANTITY");
  }
  const released = reservation.quantity - newQuantity;
  return {
    line: {
      ...line,
      available: line.available + released,
      held: Math.max(0, line.held - released),
      version: line.version + 1,
    },
    reservation:
      newQuantity === 0
        ? { ...reservation, quantity: 0, status: "RELEASED" as const, releaseReason: "ADJUSTED" as const }
        : { ...reservation, quantity: newQuantity },
    released,
  };
}

/* ------------------------------------------------------------------------ */
/* Vehicle capacity                                                          */
/* ------------------------------------------------------------------------ */

/** Cargo slots one unit takes. A rolled sleeping bag is bulkier than a folded blanket. */
export const SLOT_COST: Record<string, number> = {
  THERMAL_BLANKET: 1,
  WINTER_COAT: 1,
  SLEEPING_BAG: 2,
  BLANKET: 1,
  JACKET: 1,
};

export interface VehicleCapacity {
  vehicleId: string;
  capacitySlots: number;
}

export function slotsFor(item: string, quantity: number) {
  return (SLOT_COST[item] ?? 1) * quantity;
}

export function checkVehicleCapacity(
  vehicle: VehicleCapacity,
  load: readonly Pick<Reservation, "item" | "quantity" | "status" | "vehicleId">[],
  addItem: string,
  addQuantity: number,
) {
  const used = load
    .filter((r) => r.vehicleId === vehicle.vehicleId && (r.status === "HELD" || r.status === "COLLECTED"))
    .reduce((n, r) => n + slotsFor(r.item, r.quantity), 0);
  const needed = slotsFor(addItem, addQuantity);
  return { ok: used + needed <= vehicle.capacitySlots, used, needed, capacity: vehicle.capacitySlots };
}
