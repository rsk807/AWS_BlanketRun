import { SUPPLY_ITEMS, type BandId, type SupplyItem, type UrgencyLevel } from "./demand-policy";

import type { ForecastFreshness } from "./forecast";
import type { DemandCalculation } from "./shelter-demand";

/** Bumped whenever the calculation itself changes meaning. */
export const ENGINE_VERSION = "cold-wave-engine-1";

export type ApprovalStatus = "PENDING_REVIEW" | "ACCEPTED" | "EDITED" | "REJECTED";

export interface NeedItem {
  /** Total recommended requirement for the night (occupancy × target). */
  required: number;
  /** Shelter stock the calculation used. */
  existing: number;
  /** System recommendation: additional quantity to send. */
  suggested: number;
  /** Shelter-approved additional quantity. Null until the shelter decides. */
  approved: number | null;
  status: ApprovalStatus;
  /** Suggested value at the moment the shelter decided, to flag later changes. */
  suggestedAtDecision: number | null;
  /** Units delivered against the approved quantity since the decision. */
  deliveredAgainstApproval: number;
}

export type NeedAction =
  | "SUGGESTION_CREATED"
  | "SUGGESTION_UPDATED"
  | "ACCEPTED"
  | "EDITED"
  | "REJECTED"
  | "DELIVERY_RECORDED";

export interface NeedHistoryEntry {
  at: string;
  /** Authenticated actor id when one exists; "system" for the scheduler. */
  actor: string;
  action: NeedAction;
  item?: SupplyItem;
  from?: number | null;
  to?: number | null;
  note?: string;
}

export interface NeedForecastRef {
  source: "open-meteo" | "sample";
  periodStartLocal: string;
  periodEndLocal: string;
  minTemperatureC: number;
  minAtLocal: string | null;
  timezone: string;
  retrievedAt: string;
  freshness: ForecastFreshness;
}

export interface NeedRecord {
  shelterId: string;
  /** Local date the night starts on. One record per shelter per night. */
  periodKey: string;
  calculationVersion: string;
  /** Inputs the suggestion was computed from; identical inputs never rewrite. */
  inputFingerprint: string;
  forecast: NeedForecastRef;
  band: BandId;
  bandLabel: string;
  occupancy: number;
  urgency: UrgencyLevel;
  items: Record<SupplyItem, NeedItem>;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency revision, incremented on every write. */
  revision: number;
  history: NeedHistoryEntry[];
}

const HISTORY_LIMIT = 50;

export function calculationVersion(policyVersion: string) {
  return `${ENGINE_VERSION}/${policyVersion}`;
}

export function inputFingerprint(calc: DemandCalculation, urgency: UrgencyLevel) {
  const items = SUPPLY_ITEMS.map((i) => `${i}:${calc.items[i].required}/${calc.items[i].existing}`).join(",");
  return [calc.policyVersion, calc.band, calc.nightMinC.toFixed(1), calc.occupancy, items, urgency].join("|");
}

/** Idempotency key for a scheduled write: one suggestion per shelter, night and calculation. */
export function needRecordKey(shelterId: string, periodKey: string) {
  return { pk: `SHELTER#${shelterId}`, sk: `NEED#${periodKey}` };
}

function withHistory(record: NeedRecord, entries: NeedHistoryEntry[]): NeedHistoryEntry[] {
  return [...entries.toReversed(), ...record.history].slice(0, HISTORY_LIMIT);
}

export interface SuggestionContext {
  shelterId: string;
  periodKey: string;
  forecast: NeedForecastRef;
  urgency: UrgencyLevel;
  now: string;
}

export type SuggestionOutcome =
  | { kind: "created"; record: NeedRecord }
  | { kind: "updated"; record: NeedRecord; changedItems: SupplyItem[] }
  | { kind: "unchanged"; record: NeedRecord };

/**
 * Merges a fresh calculation into the stored record for the same night.
 *
 * - Same inputs as last time: nothing is written (repeat hourly runs are no-ops).
 * - New inputs: required, existing and suggested quantities update, but the
 *   shelter's decision and approved quantity are never touched. If the
 *   suggestion moves after a decision the item shows that it changed.
 */
export function applySuggestion(
  previous: NeedRecord | null,
  calc: DemandCalculation,
  ctx: SuggestionContext,
): SuggestionOutcome {
  const fingerprint = inputFingerprint(calc, ctx.urgency);
  const version = calculationVersion(calc.policyVersion);

  if (!previous || previous.periodKey !== ctx.periodKey || previous.shelterId !== ctx.shelterId) {
    const items = {} as Record<SupplyItem, NeedItem>;
    for (const item of SUPPLY_ITEMS) {
      const req = calc.items[item];
      items[item] = {
        required: req.required,
        existing: req.existing,
        suggested: req.shortfall,
        approved: null,
        status: "PENDING_REVIEW",
        suggestedAtDecision: null,
        deliveredAgainstApproval: 0,
      };
    }
    return {
      kind: "created",
      record: {
        shelterId: ctx.shelterId,
        periodKey: ctx.periodKey,
        calculationVersion: version,
        inputFingerprint: fingerprint,
        forecast: ctx.forecast,
        band: calc.band,
        bandLabel: calc.bandLabel,
        occupancy: calc.occupancy,
        urgency: ctx.urgency,
        items,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        revision: 1,
        history: [{ at: ctx.now, actor: "system", action: "SUGGESTION_CREATED" }],
      },
    };
  }

  if (previous.inputFingerprint === fingerprint && previous.calculationVersion === version) {
    return { kind: "unchanged", record: previous };
  }

  const changedItems: SupplyItem[] = [];
  const entries: NeedHistoryEntry[] = [];
  const items = { ...previous.items };
  for (const item of SUPPLY_ITEMS) {
    const req = calc.items[item];
    const before = previous.items[item];
    if (before.suggested !== req.shortfall) {
      changedItems.push(item);
      entries.push({
        at: ctx.now,
        actor: "system",
        action: "SUGGESTION_UPDATED",
        item,
        from: before.suggested,
        to: req.shortfall,
      });
    }
    items[item] = { ...before, required: req.required, existing: req.existing, suggested: req.shortfall };
  }

  return {
    kind: "updated",
    changedItems,
    record: {
      ...previous,
      calculationVersion: version,
      inputFingerprint: fingerprint,
      forecast: ctx.forecast,
      band: calc.band,
      bandLabel: calc.bandLabel,
      occupancy: calc.occupancy,
      urgency: ctx.urgency,
      items,
      updatedAt: ctx.now,
      revision: previous.revision + 1,
      history: withHistory(previous, entries),
    },
  };
}

export class NeedDecisionError extends Error {
  override name = "NeedDecisionError";
}

export const MAX_APPROVED_QTY = 100_000;

export type NeedDecision =
  | { kind: "accept" }
  | { kind: "edit"; quantity: number; note?: string }
  | { kind: "reject"; note?: string };

/** Applies a shelter decision to one item. Pure; callers persist with a revision check. */
export function decideNeed(
  record: NeedRecord,
  item: SupplyItem,
  decision: NeedDecision,
  actor: string,
  now: string,
): NeedRecord {
  const before = record.items[item];
  let after: NeedItem;
  let entry: NeedHistoryEntry;
  switch (decision.kind) {
    case "accept":
      after = { ...before, approved: before.suggested, status: "ACCEPTED", suggestedAtDecision: before.suggested };
      entry = { at: now, actor, action: "ACCEPTED", item, from: before.approved, to: before.suggested };
      break;
    case "edit": {
      const q = decision.quantity;
      if (!Number.isInteger(q) || q < 0 || q > MAX_APPROVED_QTY) {
        throw new NeedDecisionError(`Quantity must be a whole number between 0 and ${MAX_APPROVED_QTY}.`);
      }
      after = { ...before, approved: q, status: "EDITED", suggestedAtDecision: before.suggested };
      entry = { at: now, actor, action: "EDITED", item, from: before.approved, to: q, note: decision.note };
      break;
    }
    case "reject":
      after = { ...before, approved: 0, status: "REJECTED", suggestedAtDecision: before.suggested };
      entry = { at: now, actor, action: "REJECTED", item, from: before.approved, to: 0, note: decision.note };
      break;
  }
  // A new decision starts a new approved quantity; earlier deliveries already
  // raised the shelter's existing stock, which the suggestion accounts for.
  after.deliveredAgainstApproval = 0;
  return {
    ...record,
    items: { ...record.items, [item]: after },
    updatedAt: now,
    revision: record.revision + 1,
    history: withHistory(record, [entry]),
  };
}

/** Records units handed over at the shelter against its approved quantity. */
export function recordNeedDelivery(record: NeedRecord, item: SupplyItem, quantity: number, actor: string, now: string) {
  const before = record.items[item];
  const after = { ...before, deliveredAgainstApproval: before.deliveredAgainstApproval + Math.max(0, quantity) };
  return {
    ...record,
    items: { ...record.items, [item]: after },
    updatedAt: now,
    revision: record.revision + 1,
    history: withHistory(record, [
      {
        at: now,
        actor,
        action: "DELIVERY_RECORDED" as const,
        item,
        from: before.deliveredAgainstApproval,
        to: after.deliveredAgainstApproval,
      },
    ]),
  };
}

/** Whether the suggestion moved since the shelter last decided. */
export function suggestionChangedSinceDecision(item: NeedItem) {
  return item.status !== "PENDING_REVIEW" && item.suggestedAtDecision !== item.suggested;
}

/**
 * Additional quantity this item still needs, from the shelter's point of view:
 *   decided  → approved − delivered since the decision
 *   pending  → the suggestion (already net of existing stock)
 *   rejected → 0
 */
export function outstandingForItem(item: NeedItem): { approved: number; pending: number } {
  if (item.status === "PENDING_REVIEW") return { approved: 0, pending: item.suggested };
  return { approved: Math.max(0, (item.approved ?? 0) - item.deliveredAgainstApproval), pending: 0 };
}
