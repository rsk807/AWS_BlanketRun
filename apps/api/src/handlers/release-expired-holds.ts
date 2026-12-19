import { loadConfig } from "../config";
import { errorMessage, log } from "../log";
import { findExpiredHolds, release } from "../reservations/dynamo-reservations";
import { documentClient } from "../store/dynamo";

/**
 * Releases reservations whose 15-minute hold has passed. Scheduled every
 * minute. DynamoDB's own TTL deletes items "eventually" (often hours later),
 * so it cannot be relied on to return stock on time; this sweeper does that,
 * and each release is conditional on the hold still being HELD, so a stock
 * unit is returned exactly once.
 */
export async function handler() {
  const config = loadConfig();
  const doc = documentClient();
  const now = Date.now();
  const expired = await findExpiredHolds(doc, config.tableName, now);
  let released = 0;
  let alreadyHandled = 0;
  let failed = 0;
  for (const r of expired) {
    try {
      if (await release(doc, config.tableName, r, "EXPIRED", now)) released++;
      else alreadyHandled++;
    } catch (err) {
      failed++;
      log.error("holds.release_failed", { requestId: r.requestId, error: errorMessage(err) });
    }
  }
  log.info("holds.sweep_complete", { found: expired.length, released, alreadyHandled, failed });
  return { found: expired.length, released, alreadyHandled, failed };
}
