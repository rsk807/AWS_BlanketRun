import { loadConfig } from "../config";
import { errorMessage, errorName, log } from "../log";
import { findExpiredHolds, release } from "../reservations/dynamo-reservations";
import { documentClient, type Doc } from "../store/dynamo";
import { withLock } from "../store/lease-lock";

import type { Context } from "aws-lambda";

export const CLEANUP_LOCK = "reservation-cleanup";

export interface SweepSummary {
  skipped?: "busy";
  found: number;
  released: number;
  alreadyHandled: number;
  failed: number;
  /** True when the time budget ran out with holds still waiting (the next minute continues). */
  truncated: boolean;
}

export class SweepIncompleteError extends Error {
  override name = "SweepIncompleteError";
  constructor(readonly summary: SweepSummary) {
    super(`Hold sweep had ${summary.failed} failed release(s)`);
  }
}

/**
 * Releases every hold whose 15-minute expiry has passed, page by page, until
 * none are left or the time budget runs out.
 *
 * - Exactly once: each release is a transaction conditional on the hold still
 *   being HELD with the same quantity, so overlapping sweeps, a cancellation or
 *   a pickup racing the sweep can never return stock twice.
 * - The `reservation-cleanup` lease only stops two sweeps from doing the same
 *   work at once; correctness never depends on it.
 * - One failing hold never blocks the rest. Failures are logged by request id
 *   and, after the sweep, raised as an error so the invocation shows up in the
 *   function's Errors metric. The hold stays HELD and in the index, so the next
 *   minute's sweep tries it again.
 * - DynamoDB TTL is not involved: it deletes items "eventually", often hours late.
 */
export async function sweepExpiredHolds(
  doc: Doc,
  table: string,
  nowMs: number,
  opts: { canContinue: () => boolean; pageSize?: number },
): Promise<SweepSummary> {
  const summary: SweepSummary = { found: 0, released: 0, alreadyHandled: 0, failed: 0, truncated: false };
  let startKey: Record<string, unknown> | undefined;
  do {
    if (!opts.canContinue()) {
      summary.truncated = true;
      break;
    }
    const page = await findExpiredHolds(doc, table, nowMs, opts.pageSize ?? 100, startKey);
    startKey = page.next;
    summary.found += page.holds.length;
    for (const r of page.holds) {
      if (!opts.canContinue()) {
        summary.truncated = true;
        break;
      }
      try {
        if (await release(doc, table, r, "EXPIRED", nowMs)) summary.released++;
        else summary.alreadyHandled++;
      } catch (err) {
        summary.failed++;
        log.error("holds.release_failed", {
          requestId: r.requestId,
          error: errorName(err),
          message: errorMessage(err),
        });
      }
    }
  } while (startKey && !summary.truncated);
  return summary;
}

/** Scheduled every minute (EventBridge Scheduler, no retries: the next minute is the retry). */
export async function handler(_event?: unknown, context?: Pick<Context, "getRemainingTimeInMillis">) {
  const config = loadConfig();
  const doc = documentClient();
  const remaining = () => context?.getRemainingTimeInMillis() ?? Number.POSITIVE_INFINITY;
  const result = await withLock(
    doc,
    config.tableName,
    CLEANUP_LOCK,
    (lease) =>
      sweepExpiredHolds(doc, config.tableName, Date.now(), {
        canContinue: () => lease.held() && remaining() > 10_000,
      }),
    { leaseMs: 30_000, retries: 0 },
  );
  if (!result.ok) {
    log.info("holds.sweep_busy", { lock: CLEANUP_LOCK });
    return { skipped: "busy", found: 0, released: 0, alreadyHandled: 0, failed: 0, truncated: false };
  }
  const summary = result.value;
  log.info("holds.sweep_complete", { ...summary });
  if (summary.failed > 0) throw new SweepIncompleteError(summary);
  return summary;
}
