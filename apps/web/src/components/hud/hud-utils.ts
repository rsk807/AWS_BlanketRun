import type { ActivityEvent, ShelterUrgency, VolunteerStatus } from "@/types/domain";

export function urgencyTone(urgency: ShelterUrgency) {
  switch (urgency) {
    case "CRITICAL":
      return { dot: "bg-red-400", text: "text-red-300", bar: "bg-red-400", label: "Critical" };
    case "HIGH":
      return { dot: "bg-amber-400", text: "text-amber-300", bar: "bg-amber-400", label: "High" };
    case "MEDIUM":
      return { dot: "bg-sky-400", text: "text-sky-300", bar: "bg-sky-400", label: "Medium" };
    default:
      return { dot: "bg-emerald-400", text: "text-emerald-300", bar: "bg-emerald-400", label: "Low" };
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
