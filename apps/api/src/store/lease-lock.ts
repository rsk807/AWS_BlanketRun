import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";

import { errorMessage, errorName, log } from "../log";

import type { Doc } from "./dynamo";

/**
 * Lease locks in the main table, for work that must not run twice at once
 * (scheduled jobs). Stock and reservations do NOT use these: they stay safe
 * through conditional writes and transactions, which hold under any amount of
 * concurrency without a lock.
 *
 *   LOCK#<name>   LOCK   owner, expiresAt (epoch ms), fence, acquiredAt
 *
 * Acquire is one conditional write:
 *   attribute_not_exists(pk) OR expiresAt < :now
 * It also increments `fence`, so every successful acquisition gets a larger
 * fencing token than the last one, atomically with taking the lease.
 *
 * Release clears the owner (conditional on the owner) instead of deleting the
 * item, so the fence counter never goes back to zero. A worker that lost its
 * lease can never release, renew or write under a newer holder's lease.
 *
 * Protected writes carry `leaseCondition(...)` as a ConditionCheck in the same
 * transaction: the write commits only if this worker still holds this fence
 * and the lease has not expired. A paused or slow worker whose lease ran out
 * therefore cannot commit anything, even if it never noticed the loss.
 *
 * Time: expiresAt is written from the acquiring Lambda's clock and compared
 * with other Lambdas' clocks. Lambda hosts are NTP-synchronised (Amazon Time
 * Sync), so skew is far below a second; the holder also stops starting new
 * work `safetyMarginMs` before its local deadline, which covers skew plus one
 * request's latency. DynamoDB TTL is not used: it deletes "eventually", so an
 * expired lease is taken over by the condition above, never by TTL.
 */

export const lockKey = (name: string) => ({ pk: `LOCK#${name}`, sk: "LOCK" });

export interface LeaseOptions {
  /** How long a lease lasts without renewal. Default 30 s. */
  leaseMs?: number;
  /** Extra acquisition attempts when the lock is busy. Default 0 (busy returns at once). */
  retries?: number;
  /** Backoff: full jitter between 0 and min(maxDelayMs, baseDelayMs * 2^attempt). */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Renewal interval for withLock. Default leaseMs / 3. */
  heartbeatMs?: number;
  /** Stop starting new work this long before the local deadline. Default min(5 s, leaseMs / 4). */
  safetyMarginMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

interface Resolved {
  leaseMs: number;
  retries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  heartbeatMs: number;
  safetyMarginMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

function resolve(o: LeaseOptions = {}): Resolved {
  const leaseMs = o.leaseMs ?? 30_000;
  if (!(leaseMs >= 1_000)) throw new Error("leaseMs must be at least 1000");
  return {
    leaseMs,
    retries: Math.max(0, Math.min(o.retries ?? 0, 10)),
    baseDelayMs: o.baseDelayMs ?? 200,
    maxDelayMs: o.maxDelayMs ?? 5_000,
    heartbeatMs: o.heartbeatMs ?? Math.floor(leaseMs / 3),
    safetyMarginMs: o.safetyMarginMs ?? Math.min(5_000, Math.floor(leaseMs / 4)),
    now: o.now ?? Date.now,
    sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    random: o.random ?? Math.random,
  };
}

export interface Lease {
  name: string;
  /** Random per acquisition; identifies this holder. */
  owner: string;
  /** Monotonically increasing per lock name. */
  fence: number;
  /** Local deadline: start of the acquire request + leaseMs (conservative). */
  deadline: number;
}

export type AcquireResult = { ok: true; lease: Lease } | { ok: false; reason: "busy" };

export class LeaseLostError extends Error {
  override name = "LeaseLostError";
  constructor(
    readonly lockName: string,
    why: string,
  ) {
    super(`Lost the "${lockName}" lease: ${why}`);
  }
}

const isConditionFailure = (err: unknown) => errorName(err) === "ConditionalCheckFailedException";

/** One attempt to take the lease. Busy → { ok: false }; other errors propagate. */
async function tryAcquire(doc: Doc, table: string, name: string, o: Resolved): Promise<AcquireResult> {
  const owner = randomUUID();
  const startedAt = o.now();
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: lockKey(name),
        UpdateExpression: "SET #owner = :o, expiresAt = :exp, acquiredAt = :now, lockName = :name ADD fence :one",
        ConditionExpression: "attribute_not_exists(pk) OR expiresAt < :now",
        ExpressionAttributeNames: { "#owner": "owner" },
        ExpressionAttributeValues: {
          ":o": owner,
          ":exp": startedAt + o.leaseMs,
          ":now": startedAt,
          ":name": name,
          ":one": 1,
        },
        ReturnValues: "ALL_NEW",
      }),
    );
    const fence = Number(res.Attributes?.fence);
    if (!Number.isInteger(fence) || fence < 1) throw new Error(`Lock ${name} returned no fencing token`);
    return { ok: true, lease: { name, owner, fence, deadline: startedAt + o.leaseMs } };
  } catch (err) {
    if (isConditionFailure(err)) return { ok: false, reason: "busy" };
    throw err;
  }
}

/** Takes the lease, retrying a busy lock up to `retries` times with jittered exponential backoff. */
export async function acquireLock(
  doc: Doc,
  table: string,
  name: string,
  options?: LeaseOptions,
): Promise<AcquireResult> {
  const o = resolve(options);
  for (let attempt = 0; ; attempt++) {
    const got = await tryAcquire(doc, table, name, o);
    if (got.ok || attempt >= o.retries) return got;
    await o.sleep(Math.floor(o.random() * Math.min(o.maxDelayMs, o.baseDelayMs * 2 ** attempt)));
  }
}

/**
 * Extends the lease if this holder still owns it. Returns the new lease, or
 * null when ownership was lost (someone else took it, or it was released).
 * Other errors propagate: the caller decides whether a transient failure is fatal.
 */
export async function renewLock(doc: Doc, table: string, lease: Lease, options?: LeaseOptions): Promise<Lease | null> {
  const o = resolve(options);
  const startedAt = o.now();
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: lockKey(lease.name),
        UpdateExpression: "SET expiresAt = :exp",
        ConditionExpression: "#owner = :o AND fence = :f",
        ExpressionAttributeNames: { "#owner": "owner" },
        ExpressionAttributeValues: { ":o": lease.owner, ":f": lease.fence, ":exp": startedAt + o.leaseMs },
      }),
    );
    return { ...lease, deadline: startedAt + o.leaseMs };
  } catch (err) {
    if (isConditionFailure(err)) return null;
    throw err;
  }
}

/**
 * Gives the lease up. Conditional on the owner, so a worker that already lost
 * the lease never clears a newer holder's lock: that case returns "not-owner",
 * which is not an error.
 */
export async function releaseLock(doc: Doc, table: string, lease: Lease): Promise<"released" | "not-owner"> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: lockKey(lease.name),
        UpdateExpression: "SET expiresAt = :zero, releasedAt = :now REMOVE #owner",
        ConditionExpression: "#owner = :o AND fence = :f",
        ExpressionAttributeNames: { "#owner": "owner" },
        ExpressionAttributeValues: { ":o": lease.owner, ":f": lease.fence, ":zero": 0, ":now": Date.now() },
      }),
    );
    return "released";
  } catch (err) {
    if (isConditionFailure(err)) return "not-owner";
    throw err;
  }
}

/**
 * ConditionCheck for a TransactWriteItems call: the transaction commits only
 * while this lease is current. Put it first in the transaction so a
 * cancellation at index 0 means "lease lost".
 */
export function leaseCondition(table: string, lease: Lease, nowMs: number) {
  return {
    ConditionCheck: {
      TableName: table,
      Key: lockKey(lease.name),
      ConditionExpression: "#owner = :leaseOwner AND fence = :leaseFence AND expiresAt > :leaseNow",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":leaseOwner": lease.owner, ":leaseFence": lease.fence, ":leaseNow": nowMs },
    },
  };
}

/** A ConditionCheck item that fences a transactional write to the current lease. */
export type WriteGuard = ReturnType<typeof leaseCondition>;

/** What a job running under withLock gets. */
export interface LeaseContext {
  readonly lease: Lease;
  /** Aborted when the lease is lost; pass to fetch and check before each unit of work. */
  readonly signal: AbortSignal;
  /** Throws LeaseLostError if the lease is lost or about to run out locally. */
  assertHeld(): void;
  /** True while it is still safe to start another unit of work. */
  held(): boolean;
  /** ConditionCheck for protected transactional writes (see leaseCondition). */
  condition(): ReturnType<typeof leaseCondition>;
}

export type WithLockResult<T> = { ok: true; value: T; fence: number } | { ok: false; reason: "busy" };

/**
 * Runs `fn` while holding the named lease, renewing it in the background.
 *
 * - Busy (after the configured retries): returns { ok: false } without running fn.
 * - Renewal: every heartbeatMs. A renewal that finds another owner aborts
 *   `signal` at once; transient renewal errors are retried on the next beat,
 *   and if the local deadline passes without a successful renewal the lease
 *   counts as lost. Renewals are serialised with release, so a late renewal can
 *   never extend a lease after it was released.
 * - Cleanup: the heartbeat stops and the lease is released in `finally`,
 *   whether fn returned or threw. Release failures are logged, not thrown, so
 *   they never hide fn's own error; the lease then simply expires.
 */
export async function withLock<T>(
  doc: Doc,
  table: string,
  name: string,
  fn: (ctx: LeaseContext) => Promise<T>,
  options?: LeaseOptions,
): Promise<WithLockResult<T>> {
  const o = resolve(options);
  const got = await acquireLock(doc, table, name, options);
  if (!got.ok) return got;

  let lease = got.lease;
  let lost: LeaseLostError | null = null;
  let stopped = false;
  const controller = new AbortController();
  const markLost = (why: string) => {
    if (lost) return;
    lost = new LeaseLostError(name, why);
    log.error("lease.lost", { lock: name, fence: lease.fence, why });
    controller.abort(lost);
  };

  // One renewal at a time; release waits for the one in flight.
  let inFlight: Promise<void> = Promise.resolve();
  const beat = () => {
    inFlight = inFlight.then(async () => {
      if (stopped || lost) return;
      if (o.now() >= lease.deadline) {
        markLost("the lease ran out before it could be renewed");
        return;
      }
      try {
        const renewed = await renewLock(doc, table, lease, options);
        if (stopped) return;
        if (renewed) lease = renewed;
        else markLost("another worker holds it now");
      } catch (err) {
        log.warn("lease.renew_failed", { lock: name, error: errorName(err), message: errorMessage(err) });
      }
    });
  };
  const timer = setInterval(beat, o.heartbeatMs);

  const ctx: LeaseContext = {
    get lease() {
      return lease;
    },
    signal: controller.signal,
    held: () => !lost && o.now() < lease.deadline - o.safetyMarginMs,
    assertHeld() {
      if (lost) throw lost;
      if (o.now() >= lease.deadline - o.safetyMarginMs) {
        markLost("the local deadline is too close to start more work");
        throw lost!;
      }
    },
    condition: () => leaseCondition(table, lease, o.now()),
  };

  try {
    const value = await fn(ctx);
    return { ok: true, value, fence: lease.fence };
  } finally {
    clearInterval(timer);
    await inFlight;
    stopped = true;
    if (!lost) {
      try {
        if ((await releaseLock(doc, table, lease)) === "not-owner") {
          log.warn("lease.release_not_owner", { lock: name, fence: lease.fence });
        }
      } catch (err) {
        log.warn("lease.release_failed", { lock: name, error: errorName(err), message: errorMessage(err) });
      }
    }
  }
}

/** Cancellation reasons of a TransactionCanceledException, or null for any other error. */
export function cancellationCodes(err: unknown): (string | undefined)[] | null {
  if (errorName(err) !== "TransactionCanceledException") return null;
  const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
  return reasons.map((r) => r.Code);
}
