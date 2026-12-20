import type { ActivityEvent, GarmentSize, IntakeBatch, ItemType, Vehicle, Volunteer } from "@/types/domain";
import type { ForecastSnapshot, NeedRecord, Reservation } from "@blanketrun/domain";

/**
 * Maps the rest of the Blanket Run API (beyond centres and shelters, which
 * live-entities.ts handles) onto the shapes the dashboards already use.
 * Nothing here invents a value: a field the API does not send stays empty.
 */

export interface ApiReservation extends Reservation {
  /** First name and last initial; never an email or full name. */
  volunteerName?: string;
}

export interface ApiVolunteer {
  volunteerId: string;
  displayName: string;
  status: "ACTIVE" | "INVITED" | "SUSPENDED";
  assignments?: { requestId: string; status: "HELD" | "COLLECTED"; centreId: string; shelterId: string }[];
}

export interface ApiVehicle {
  vehicleId: string;
  label: string;
  status: "AVAILABLE" | "OUT_OF_SERVICE";
  capacitySlots: number;
  freeSlots: number;
  homeCentreId: string | null;
  version: number;
  /** Always null: there is no tracking source. */
  position: null;
}

export interface ApiIntake {
  centreId: string;
  intakeId: string;
  item: string;
  quantity: number;
  donorRef: string;
  status: "PENDING" | "PROCESSED";
  createdAt: string;
  accepted?: number;
  rejected?: number;
  reasons?: string[];
  garmentSize?: GarmentSize;
  processedAt?: string;
}

export interface ApiAuditEntry {
  action: string;
  target?: string;
  at?: string;
  nowMs?: number;
  detail?: Record<string, unknown>;
}

export interface ApiMovement {
  centreId: string;
  item: string;
  kind: string;
  quantity: number;
  at?: string;
  createdAt?: string;
}

const ITEM_TYPES: ItemType[] = ["THERMAL_BLANKET", "WINTER_COAT", "SLEEPING_BAG"];
const isItemType = (v: string): v is ItemType => (ITEM_TYPES as string[]).includes(v);

/** Coat colours for the roster, picked from the id so a person keeps theirs across refreshes. */
const COATS = ["#b5502b", "#2f6f8f", "#6b7d3a", "#8a4f7d", "#c08a2d", "#3f5f9e"];
function coatFor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COATS[h % COATS.length]!;
}

/**
 * Volunteers for the roster. They are not placed in the 3D village: the API
 * has no positions, so `coordinates` is a placeholder the scene never draws
 * in live mode.
 */
export function toVolunteers(api: ApiVolunteer[], active: ApiReservation[]): Volunteer[] {
  return api.map((v) => {
    const runs = active.filter((r) => r.volunteerId === v.volunteerId);
    const onRoad = runs.some((r) => r.status === "COLLECTED");
    const held = runs.find((r) => r.status === "HELD");
    return {
      id: v.volunteerId,
      name: v.displayName,
      role: v.status === "ACTIVE" ? "Volunteer" : v.status === "INVITED" ? "Invited volunteer" : "Suspended",
      coatColor: coatFor(v.volunteerId),
      coordinates: [0, 0, 0],
      status: onRoad ? "DELIVERING" : held ? "ASSIGNED" : "IDLE",
      onShift: v.status === "ACTIVE",
      ...(held || runs[0] ? { assignedCentreId: (held ?? runs[0])!.centreId } : {}),
    };
  });
}

/** Vans for the claim form: only ones in service. */
export function toVehicles(api: ApiVehicle[]): Vehicle[] {
  return api
    .filter((v) => v.status === "AVAILABLE")
    .map((v) => ({
      id: v.vehicleId,
      label: v.label,
      kind: v.capacitySlots >= 30 ? "Cargo van" : "Hatchback",
      capacitySlots: v.capacitySlots,
      freeSlots: v.freeSlots,
    }));
}

export function toIntake(api: ApiIntake[], nowMs: number): IntakeBatch[] {
  return api
    .filter((b) => isItemType(b.item))
    .map((b) => {
      const received = Date.parse(b.createdAt);
      return {
        id: b.intakeId,
        centreId: b.centreId,
        donorRef: b.donorRef,
        itemType: b.item as ItemType,
        quantity: b.quantity,
        receivedMinutesAgo: Number.isFinite(received) ? Math.max(0, Math.round((nowMs - received) / 60_000)) : 0,
        status: b.status,
        ...(b.status === "PROCESSED"
          ? {
              result: {
                accepted: b.accepted ?? 0,
                rejected: b.rejected ?? 0,
                size: b.garmentSize ?? "MIXED",
                reasons: b.reasons ?? [],
                processedAt: Date.parse(b.processedAt ?? b.createdAt) || nowMs,
              },
            }
          : {}),
      };
    })
    .toSorted((a, b) => a.receivedMinutesAgo - b.receivedMinutesAgo);
}

const AUDIT_TEXT: Record<string, { type: ActivityEvent["type"]; text: string }> = {
  "reservation.reserved": { type: "RESERVATION", text: "Stock reserved for a run" },
  "reservation.collected": { type: "DISPATCH", text: "Stock collected for delivery" },
  "reservation.delivered": { type: "DELIVERY", text: "Delivery handed over" },
  "reservation.cancelled": { type: "RESERVATION", text: "Hold cancelled" },
  "reservation.released": { type: "ALERT", text: "Hold expired and returned to stock" },
  "reservation.hold_reduced": { type: "ALERT", text: "Hold reduced after a route change" },
  "donation.record": { type: "RESERVATION", text: "Donation recorded" },
  "intake.process": { type: "RESERVATION", text: "Donation batch checked" },
  "shelter.counts": { type: "RESERVATION", text: "Shelter counts updated" },
  "route_change.confirm": { type: "ALERT", text: "Route change confirmed" },
  "need.accept": { type: "RESERVATION", text: "Demand suggestion accepted" },
  "need.edit": { type: "RESERVATION", text: "Demand suggestion edited" },
  "need.reject": { type: "RESERVATION", text: "Demand suggestion rejected" },
};

const MOVEMENT_TEXT: Record<string, { type: ActivityEvent["type"]; text: string }> = {
  RESERVED: { type: "RESERVATION", text: "held for a run" },
  COLLECTED: { type: "DISPATCH", text: "collected for delivery" },
  DELIVERED: { type: "DELIVERY", text: "delivered" },
  RELEASED: { type: "ALERT", text: "returned to stock after a hold expired" },
  CANCELLED: { type: "RESERVATION", text: "returned to stock after a cancelled hold" },
  INTAKE_ACCEPTED: { type: "RESERVATION", text: "added from donations" },
  HOLD_REDUCED: { type: "ALERT", text: "returned after a route change" },
};

const ITEM_WORD: Record<string, string> = {
  THERMAL_BLANKET: "blankets",
  WINTER_COAT: "coats",
  SLEEPING_BAG: "sleeping bags",
};

/**
 * The activity feed. Admins read the audit log; everyone else sees stock
 * movements at the centres. No actor, donor or volunteer identity is shown.
 */
export function toEvents(
  audit: ApiAuditEntry[] | null,
  movements: ApiMovement[],
  names: Map<string, string>,
): ActivityEvent[] {
  if (audit) {
    return audit
      .map((e, i) => {
        const known = AUDIT_TEXT[e.action];
        const at = e.nowMs ?? Date.parse(e.at ?? "");
        const shelterId = typeof e.detail?.shelterId === "string" ? e.detail.shelterId : undefined;
        const where = names.get(shelterId ?? e.target?.split("#")[1] ?? "");
        return {
          id: `audit-${i}-${at}`,
          at: Number.isFinite(at) ? at : undefined,
          type: known?.type ?? ("RESERVATION" as const),
          message: `${known?.text ?? e.action}${where ? ` · ${where}` : ""}`,
        };
      })
      .toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, 100);
  }
  return movements
    .map((m, i) => {
      const known = MOVEMENT_TEXT[m.kind];
      const at = Date.parse(m.at ?? m.createdAt ?? "");
      return {
        id: `move-${m.centreId}-${i}-${at}`,
        at: Number.isFinite(at) ? at : undefined,
        type: known?.type ?? ("RESERVATION" as const),
        message: `${m.quantity} ${ITEM_WORD[m.item] ?? m.item} ${known?.text ?? m.kind.toLowerCase()} · ${
          names.get(m.centreId) ?? m.centreId
        }`,
      };
    })
    .toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0))
    .slice(0, 100);
}

export interface LiveExtras {
  reservations: Reservation[];
  volunteers: Volunteer[];
  vehicles: Vehicle[];
  intake: IntakeBatch[];
  needs: Record<string, NeedRecord>;
  forecasts: Record<string, ForecastSnapshot>;
  events: ActivityEvent[];
  /** Modules that couldn't be read this time; their last values stay on screen. */
  failed: string[];
}
