import type { SimPhase } from "@/simulation/traffic";
import type { ActivityEvent, ItemType, ShelterUrgency, VolunteerStatus } from "@/types/domain";

export function urgencyTone(urgency: ShelterUrgency) {
  switch (urgency) {
    case "CRITICAL":
      return { dot: "bg-red-400", text: "text-red-300", bar: "bg-red-400", label: "Critical" };
    case "HIGH":
      return { dot: "bg-amber-400", text: "text-amber-300", bar: "bg-amber-400", label: "High" };
    case "MEDIUM":
      return { dot: "bg-sky-400", text: "text-sky-300", bar: "bg-sky-400", label: "Elevated" };
    default:
      return { dot: "bg-emerald-400", text: "text-emerald-300", bar: "bg-emerald-400", label: "Normal" };
  }
}

export const EVENT_TONE: Record<ActivityEvent["type"], { dot: string; label: string }> = {
  DISPATCH: { dot: "bg-amber-400", label: "Dispatch" },
  ALERT: { dot: "bg-red-400", label: "Alert" },
  RESERVATION: { dot: "bg-sky-400", label: "Reservation" },
  DELIVERY: { dot: "bg-emerald-400", label: "Delivered" },
};

export const VOLUNTEER_STATUS_LABEL: Record<VolunteerStatus, string> = {
  IDLE: "Available",
  ASSIGNED: "Assigned",
  EN_ROUTE_PICKUP: "En route to pickup",
  DELIVERING: "Delivering",
};

export function pct(part: number, whole: number) {
  if (whole <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

/** Lower-case plural item names for running text, e.g. "12 sleeping bags". */
export const ITEM_LABEL: Record<ItemType, string> = {
  THERMAL_BLANKET: "thermal blankets",
  WINTER_COAT: "insulated coats",
  SLEEPING_BAG: "sleeping bags",
};

/** Labels for the demonstration delivery simulation phases. */
export const PHASE_META: Record<SimPhase, { label: string; tone: string; dot: string }> = {
  waiting: { label: "Loading at depot", tone: "text-slate-300", dot: "bg-slate-400" },
  outbound: { label: "En route", tone: "text-amber-300", dot: "bg-amber-400" },
  unloading: { label: "Unloading", tone: "text-sky-300", dot: "bg-sky-400" },
  returning: { label: "Returning to depot", tone: "text-emerald-300", dot: "bg-emerald-400" },
  parked: { label: "Back at depot", tone: "text-slate-400", dot: "bg-slate-500" },
};
