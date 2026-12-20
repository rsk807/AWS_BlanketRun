/**
 * Pure helpers for the administration screens: what a place edit changes,
 * and how an audit entry reads. No I/O, so they are tested directly.
 */

/** Places added and removed by an edit, in the order the admin sees them. */
export function placesChange(before: readonly string[], after: readonly string[]) {
  return {
    added: after.filter((id) => !before.includes(id)),
    removed: before.filter((id) => !after.includes(id)),
  };
}

/** Audit entries are kept 400 days (apps/api store/records.ts). */
export const AUDIT_DAYS = 400;

/** The date range the audit page may ask for, as YYYY-MM-DD in UTC (the API's day key). */
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function auditDayBounds(nowMs: number) {
  return { min: utcDay(nowMs - AUDIT_DAYS * 86_400_000), max: utcDay(nowMs) };
}

export interface AuditEntry {
  at: string;
  action: string;
  actor: string;
  target: string;
  ref?: string;
  detail?: Record<string, unknown>;
}

export const AUDIT_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "accounts", label: "Accounts" },
  { id: "places", label: "Places" },
  { id: "stock", label: "Stock" },
  { id: "reservations", label: "Reservations" },
  { id: "vans", label: "Vans" },
  { id: "demand", label: "Demand" },
  { id: "sign-in", label: "Sign-ins" },
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]["id"];

const ACTIONS: Record<string, { label: string; category: Exclude<AuditCategory, "all"> }> = {
  "auth.sign_in": { label: "Signed in", category: "sign-in" },
  "auth.sign_out": { label: "Signed out", category: "sign-in" },
  "user.invite": { label: "Invited a person", category: "accounts" },
  "user.update": { label: "Changed an account", category: "accounts" },
  "access_request.approve": { label: "Approved an access request", category: "accounts" },
  "access_request.reject": { label: "Rejected an access request", category: "accounts" },
  "access_request.reopen": { label: "Reopened an access request", category: "accounts" },
  "centre.register": { label: "Registered a centre", category: "places" },
  "shelter.register": { label: "Registered a shelter", category: "places" },
  "shelter.profile": { label: "Edited a shelter", category: "places" },
  "shelter.pin_set": { label: "Set a handover PIN", category: "places" },
  "shelter.counts": { label: "Updated shelter counts", category: "demand" },
  "config.demand_policy": { label: "Changed the demand policy", category: "demand" },
  "route_change.confirm": { label: "Confirmed a demand decision", category: "demand" },
  "donation.record": { label: "Recorded a donation", category: "stock" },
  "intake.process": { label: "Recorded quality checks", category: "stock" },
  "vehicle.register": { label: "Registered a van", category: "vans" },
  "vehicle.status": { label: "Changed a van's status", category: "vans" },
  "reservation.reserved": { label: "Reserved stock", category: "reservations" },
  "reservation.collected": { label: "Collected a reservation", category: "reservations" },
  "reservation.delivered": { label: "Delivered a reservation", category: "reservations" },
  "reservation.cancelled": { label: "Cancelled a hold", category: "reservations" },
  "reservation.released": { label: "Released an expired hold", category: "reservations" },
};

export function auditAction(action: string) {
  const known = ACTIONS[action];
  if (known) return known;
  const prefix = action.split(".")[0] ?? "";
  const category: Exclude<AuditCategory, "all"> =
    prefix === "reservation"
      ? "reservations"
      : prefix === "vehicle"
        ? "vans"
        : prefix === "auth"
          ? "sign-in"
          : "accounts";
  return { label: action.replace(/[._]/g, " "), category };
}

export function inCategory(entry: AuditEntry, category: AuditCategory) {
  return category === "all" || auditAction(entry.action).category === category;
}

/** Names the page knows: people (admins see the People list), centres, shelters and vans. */
export interface AuditNames {
  people: ReadonlyMap<string, string>;
  centres: ReadonlyMap<string, string>;
  shelters: ReadonlyMap<string, string>;
  vans: ReadonlyMap<string, string>;
}

const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

export function actorName(actor: string, names: AuditNames) {
  const known = names.people.get(actor);
  if (known) return known;
  // Scheduled jobs write their own name (for example "release-expired-holds").
  return UUIDISH.test(actor) ? "Former or unknown account" : "Scheduled job";
}

/** "USER#…", "SHELTER#…" and so on, as a name when the page knows it. */
export function targetName(target: string, names: AuditNames) {
  const [kind = "", id = ""] = target.split("#");
  const lookup =
    kind === "USER"
      ? names.people
      : kind === "SHELTER"
        ? names.shelters
        : kind === "CENTRE"
          ? names.centres
          : kind === "VEHICLE"
            ? names.vans
            : null;
  const name = lookup?.get(id);
  const noun: Record<string, string> = {
    USER: "Account",
    SHELTER: "Shelter",
    CENTRE: "Centre",
    VEHICLE: "Van",
    RES: "Reservation",
    REQUEST: "Access request",
    CONFIG: "Setting",
  };
  if (name) return name;
  if (kind === "USER") return "Account";
  return id ? `${noun[kind] ?? kind} ${id}` : target;
}

const STATUS: Record<string, string> = {
  ACTIVE: "active",
  SUSPENDED: "suspended",
  AVAILABLE: "available",
  OUT_OF_SERVICE: "out of service",
};

/**
 * The detail as short readable lines. Only operational fields are shown; the
 * API never stores emails, PINs or tokens in audit entries, and anything that
 * looks like one is dropped here as well.
 */
const list = (ids: unknown, map: ReadonlyMap<string, string>) =>
  Array.isArray(ids) ? ids.map((x) => map.get(String(x)) ?? String(x)).join(", ") || "none" : null;

/** A scalar as text; anything else (objects, arrays) is not shown. */
const scalar = (v: unknown): string | null =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null;

export function detailLines(entry: AuditEntry, names: AuditNames): string[] {
  const d = entry.detail ?? {};
  const out: string[] = [];
  if (entry.action === "user.update") {
    if (typeof d.status === "string")
      out.push(
        `Status: ${STATUS[scalar(d.fromStatus) ?? ""] ?? scalar(d.fromStatus) ?? "?"} → ${STATUS[d.status] ?? d.status}`,
      );
    // A place line only when that list was part of the change and isn't empty on both sides.
    const placeLine = (label: string, to: unknown, from: unknown, map: ReadonlyMap<string, string>) => {
      if (!Array.isArray(to)) return;
      const before = Array.isArray(from) ? from : [];
      if (to.length === 0 && before.length === 0) return;
      out.push(`${label}: ${Array.isArray(from) ? list(from, map) : "earlier list not recorded"} → ${list(to, map)}`);
    };
    placeLine("Shelters", d.shelterIds, d.fromShelterIds, names.shelters);
    placeLine("Centres", d.centreIds, d.fromCentreIds, names.centres);
    return out;
  }
  if (entry.action === "vehicle.status" && typeof d.status === "string") return [`Now ${STATUS[d.status] ?? d.status}`];
  for (const [k, v] of Object.entries(d)) {
    const text = scalar(v);
    if (text === null) continue;
    if (/email|hash|token|secret|password|pin|code|sub$/i.test(k) || /@|^\$2[aby]?\$/.test(text)) continue;
    out.push(`${k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ")}: ${text}`);
  }
  return out.slice(0, 6);
}
