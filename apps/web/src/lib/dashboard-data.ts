import { bandForTemperature, type NeedRecord, type SupplyItem } from "@blanketrun/domain";

import { SAMPLE_DAILY_DELIVERED, SAMPLE_DAILY_RECEIVED } from "@/data/sample-history";
import { inboundByShelter } from "@/store/operations";

import type { DonationCentre, IntakeBatch, Shelter } from "@/types/domain";
import type { ForecastSnapshot, NightForecast, Reservation } from "@blanketrun/domain";

/**
 * Pure derivations for the dashboard charts, from the same store and domain
 * engine the rest of the app uses. Nothing here invents numbers except the
 * clearly labelled sample history.
 */

/** Each shelter's need record for the nearest night. */
export function nearestNeeds(needs: Record<string, NeedRecord>): Record<string, NeedRecord> {
  const out: Record<string, NeedRecord> = {};
  for (const n of Object.values(needs)) {
    const cur = out[n.shelterId];
    if (!cur || n.periodKey < cur.periodKey) out[n.shelterId] = n;
  }
  return out;
}

export interface CoverageRow {
  shelterId: string;
  name: string;
  required: number;
  onHand: number;
  inbound: number;
  stillNeeded: number;
}

/** Tonight's requirement per shelter and how much of it stock on hand and inbound deliveries cover. */
export function shelterCoverage(
  shelters: Shelter[],
  needs: Record<string, NeedRecord>,
  reservations: readonly Reservation[],
  item: SupplyItem,
): CoverageRow[] {
  const nearest = nearestNeeds(needs);
  const inbound = inboundByShelter(reservations);
  return shelters.flatMap((s) => {
    const need = nearest[s.id];
    if (!need) return [];
    const required = need.items[item].required;
    const onHand = Math.min(required, need.items[item].existing);
    const coming = Math.min(Math.max(0, required - onHand), inbound[s.id]?.[item] ?? 0);
    return [
      {
        shelterId: s.id,
        name: s.name,
        required,
        onHand,
        inbound: coming,
        stillNeeded: Math.max(0, required - onHand - coming),
      },
    ];
  });
}

export interface StageRow {
  key: string;
  label: string;
  available: number;
  held: number;
  collected: number;
  delivered: number;
}

const STAGE_ITEMS = [
  { key: "THERMAL_BLANKET", label: "Blankets" },
  { key: "WINTER_COAT", label: "Jackets" },
  { key: "SLEEPING_BAG", label: "Sleeping bags" },
] as const;

/** Stock across all centres, by item and stage. */
export function stockByStage(centres: DonationCentre[]): StageRow[] {
  return STAGE_ITEMS.map(({ key, label }) => {
    const row: StageRow = { key, label, available: 0, held: 0, collected: 0, delivered: 0 };
    for (const c of centres)
      for (const i of c.inventory)
        if (i.itemType === key) {
          row.available += i.availableQty;
          row.held += i.reservedQty;
          row.collected += i.collectedQty;
          row.delivered += i.deliveredQty;
        }
    return row;
  }).filter((r) => r.available + r.held + r.collected + r.delivered > 0);
}

export interface DistrictRow {
  district: string;
  blankets: number;
  jackets: number;
  people: number;
}

/** Tonight's total requirement grouped by district. */
export function demandByDistrict(shelters: Shelter[], needs: Record<string, NeedRecord>): DistrictRow[] {
  const nearest = nearestNeeds(needs);
  const by = new Map<string, DistrictRow>();
  for (const s of shelters) {
    const n = nearest[s.id];
    const row = by.get(s.district) ?? { district: s.district, blankets: 0, jackets: 0, people: 0 };
    row.people += s.occupancy;
    if (n) {
      row.blankets += n.items.BLANKET.required;
      row.jackets += n.items.JACKET.required;
    }
    by.set(s.district, row);
  }
  return [...by.values()].toSorted((a, b) => b.blankets + b.jackets - (a.blankets + a.jackets));
}

export interface NightDemand {
  periodKey: string;
  label: string;
  minC: number | null;
  blankets: number;
  jackets: number;
}

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const nightLabel = (periodKey: string) => DAY.format(new Date(`${periodKey}T12:00:00Z`));

/** Requirement each upcoming night would create at today's occupancy, per the demand policy. */
export function demandByNight(shelters: Shelter[], nights: Record<string, NightForecast[]>): NightDemand[] {
  const by = new Map<string, NightDemand>();
  for (const s of shelters) {
    for (const n of nights[s.id] ?? []) {
      const row = by.get(n.periodKey) ?? {
        periodKey: n.periodKey,
        label: nightLabel(n.periodKey),
        minC: null,
        blankets: 0,
        jackets: 0,
      };
      if (n.minTemperatureC !== null) {
        const band = bandForTemperature(n.minTemperatureC);
        row.blankets += s.occupancy * band.perPerson.BLANKET;
        row.jackets += s.occupancy * band.perPerson.JACKET;
        row.minC = row.minC === null ? n.minTemperatureC : Math.min(row.minC, n.minTemperatureC);
      }
      by.set(n.periodKey, row);
    }
  }
  return [...by.values()].toSorted((a, b) => a.periodKey.localeCompare(b.periodKey));
}

/** Hourly forecast averaged across shelters, starting at the current local hour. */
export function hourlyOutlook(
  forecasts: Record<string, ForecastSnapshot>,
  nowMs: number,
  hours: number,
): { labels: string[]; values: (number | null)[] } {
  const snaps = Object.values(forecasts);
  const first = snaps[0];
  if (!first || nowMs === 0) return { labels: [], values: [] };
  const local = new Date(nowMs + first.utcOffsetSeconds * 1000).toISOString().slice(0, 13);
  const start = first.time.findIndex((t) => t.slice(0, 13) >= local);
  if (start < 0) return { labels: [], values: [] };
  const labels: string[] = [];
  const values: (number | null)[] = [];
  for (let i = start; i < Math.min(first.time.length, start + hours); i++) {
    const t = first.time[i];
    const hour = t.slice(11, 16);
    labels.push(`${WEEKDAY.format(new Date(`${t.slice(0, 10)}T12:00:00Z`))} ${hour}`);
    const vals = snaps.map((s) => s.temperatureC[i]).filter((v): v is number => typeof v === "number");
    values.push(vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null);
  }
  return { labels, values };
}

export interface PipelineRow {
  key: string;
  label: string;
  count: number;
}

/** Deliveries by stage: reservations from dispatch plus the village's scheduled runs. */
export function deliveryPipeline(
  reservations: readonly Reservation[],
  deliveries: { status: "RESERVED" | "COLLECTED" | "IN_TRANSIT" | "DELIVERED" }[],
): PipelineRow[] {
  const count = (pred: (s: string) => boolean) =>
    reservations.filter((r) => pred(r.status)).length + deliveries.filter((d) => pred(d.status)).length;
  return [
    { key: "held", label: "Awaiting pickup", count: count((s) => s === "HELD" || s === "RESERVED") },
    { key: "moving", label: "On the way", count: count((s) => s === "COLLECTED" || s === "IN_TRANSIT") },
    { key: "done", label: "Delivered", count: count((s) => s === "DELIVERED") },
    { key: "closed", label: "Released or cancelled", count: count((s) => s === "RELEASED" || s === "CANCELLED") },
  ];
}

/** Daily received (passed intake) and delivered units for completed sample days, plus this session's totals. */
export function inventoryMovement(intake: IntakeBatch[], reservations: readonly Reservation[], days: number) {
  const todayReceived = intake.reduce((n, b) => n + (b.result?.accepted ?? 0), 0);
  const todayDelivered = reservations.filter((r) => r.status === "DELIVERED").reduce((n, r) => n + r.quantity, 0);
  // Only completed days are plotted: a partial "today" point would read as a collapse.
  const received = SAMPLE_DAILY_RECEIVED.slice(-days);
  const delivered = SAMPLE_DAILY_DELIVERED.slice(-days);
  const labels = received.map((_, i) => (i === received.length - 1 ? "Yesterday" : `${received.length - i} days ago`));
  return { labels, received, delivered, today: { received: todayReceived, delivered: todayDelivered } };
}
