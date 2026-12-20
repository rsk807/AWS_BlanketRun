import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  HOLD_MINUTES,
  slotsFor,
  supplyItemFor,
  validateClaim,
  type ClaimRequest,
  type Reservation,
} from "@blanketrun/domain";

import {
  clearPinFailures,
  hashPin,
  refundShelterAttempt,
  settleWrongPin,
  takePinAttempt,
  verifyPin,
} from "../security/pin";
import { cancellationCodes } from "../store/lease-lock";
import { auditItem, movementItem, type MovementKind } from "../store/records";
import { HELD_INDEX_PK, keys } from "../store/types";

import type { Doc } from "../store/dynamo";

/**
 * Reservation writes. Every change to stock is a single TransactWriteItems
 * call whose conditions make it all-or-nothing:
 *
 *   claim    stock.available >= q  AND  reservation does not exist  AND  shelter exists (and is active)
 *            (AND vehicle.freeSlots >= slots AND vehicle available, when a vehicle is named)
 *   release  reservation.status = HELD AND quantity = q (AND expiresAt <= now for expiry)
 *   collect  reservation.status = HELD AND quantity = q AND expiresAt > now
 *   deliver  reservation.status = COLLECTED AND quantity = q, after the shelter PIN matches
 *
 * Because each release is conditional on status = HELD, a hold returns its
 * stock exactly once even if the sweeper and a cancellation race. The
 * `quantity = q` condition matters too: the sweeper reads holds from an
 * eventually consistent index, and a confirmed route change can reduce a hold
 * in between. Without it, a release would return the old, larger quantity and
 * create stock that does not exist. On that condition failing, the hold is
 * re-read (strongly consistent) and the release retried with the real quantity.
 *
 * These writes need no lock: the conditions hold under any concurrency, and a
 * lock would only serialise unrelated centres.
 */

type TransactItems = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]>;

export type ClaimResponse =
  | { status: 201; reservation: Reservation }
  | { status: 200; reservation: Reservation; duplicate: true }
  | { status: 409; error: "INSUFFICIENT_STOCK" | "VEHICLE_UNAVAILABLE" | "REQUEST_ID_IN_USE" | "BUSY_RETRY" }
  | { status: 400; error: string };

export const vehicleKey = (id: string) => ({ pk: `VEHICLE#${id}`, sk: "PROFILE" });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The movement and audit records that go in the same transaction as a stock change. */
function historyItems(
  table: string,
  r: { requestId: string; centreId: string; item: string; shelterId: string },
  kind: MovementKind,
  quantity: number,
  actor: string,
  nowMs: number,
): TransactItems {
  return [
    movementItem(table, { centreId: r.centreId, item: r.item, kind, quantity, ref: r.requestId, actor, nowMs }),
    auditItem(table, {
      actor,
      action: `reservation.${kind.toLowerCase()}`,
      target: `RES#${r.requestId}`,
      ref: r.requestId,
      nowMs,
      detail: { centreId: r.centreId, shelterId: r.shelterId, item: r.item, quantity },
    }),
  ];
}

/** Builds the claim transaction (exported so tests can assert every condition is present). */
export function buildClaimTransaction(table: string, req: ClaimRequest, nowMs: number): TransactItems {
  const expiresAt = nowMs + HOLD_MINUTES * 60_000;
  const supply = supplyItemFor(req.item);
  const items: TransactItems = [
    {
      Update: {
        TableName: table,
        Key: keys.stock(req.centreId, req.item),
        UpdateExpression:
          "SET available = available - :q, held = held + :q, version = version + :one, updatedAt = :now",
        ConditionExpression: "available >= :q",
        ExpressionAttributeValues: { ":q": req.quantity, ":one": 1, ":now": new Date(nowMs).toISOString() },
      },
    },
    {
      Put: {
        TableName: table,
        Item: {
          ...keys.reservation(req.requestId),
          id: req.requestId,
          requestId: req.requestId,
          centreId: req.centreId,
          item: req.item,
          quantity: req.quantity,
          volunteerId: req.volunteerId,
          shelterId: req.shelterId,
          vehicleId: req.vehicleId,
          status: "HELD",
          heldAt: nowMs,
          expiresAt,
          // Sparse index entry: present only while HELD, so the sweeper can find expiries.
          gsi1pk: HELD_INDEX_PK,
          gsi1sk: new Date(expiresAt).toISOString(),
        },
        ConditionExpression: "attribute_not_exists(pk)",
      },
    },
    {
      Update: {
        TableName: table,
        Key: keys.shelter(req.shelterId),
        UpdateExpression: supply ? `ADD inbound_${supply} :q` : "SET lastAllocationAt = :now",
        // Closed shelters take no new deliveries. Older profiles have no `active` attribute and are open.
        ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(active) OR active = :open)",
        ExpressionAttributeValues: supply
          ? { ":q": req.quantity, ":open": true }
          : { ":now": new Date(nowMs).toISOString(), ":open": true },
      },
    },
  ];
  if (req.vehicleId) {
    items.push({
      Update: {
        TableName: table,
        Key: vehicleKey(req.vehicleId),
        UpdateExpression: "SET freeSlots = freeSlots - :n",
        ConditionExpression: "freeSlots >= :n AND (attribute_not_exists(#st) OR #st = :available)",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: { ":n": slotsFor(req.item, req.quantity), ":available": "AVAILABLE" },
      },
    });
  }
  items.push({
    Put: {
      TableName: table,
      Item: { ...keys.allocation(req.shelterId, req.requestId), requestId: req.requestId },
    },
  });
  // Lets a volunteer list their own runs without a scan.
  items.push({
    Put: {
      TableName: table,
      // Sorted by claim time ("T#" sorts after the older "RES#" pointers), so
      // the newest come first when read in reverse.
      Item: {
        pk: `VOLRES#${req.volunteerId}`,
        sk: `T#${new Date(nowMs).toISOString()}#${req.requestId}`,
        requestId: req.requestId,
      },
    },
  });
  // And a van's assignments.
  if (req.vehicleId) {
    items.push({
      Put: {
        TableName: table,
        Item: { pk: `VEHRES#${req.vehicleId}`, sk: `RES#${req.requestId}`, requestId: req.requestId },
      },
    });
  }
  items.push(...historyItems(table, req, "RESERVED", req.quantity, req.volunteerId, nowMs));
  return items;
}

/** Strongly consistent: decisions are made on the current state, never a stale copy. */
export async function getReservation(doc: Doc, table: string, requestId: string) {
  const res = await doc.send(
    new GetCommand({ TableName: table, Key: keys.reservation(requestId), ConsistentRead: true }),
  );
  return (res.Item as Reservation | undefined) ?? null;
}

/** Same request id, same content: a retry, not a new claim. */
function sameClaim(existing: Reservation, req: ClaimRequest) {
  return (
    existing.volunteerId === req.volunteerId &&
    existing.centreId === req.centreId &&
    existing.item === req.item &&
    existing.shelterId === req.shelterId &&
    (existing.vehicleId ?? null) === (req.vehicleId ?? null) &&
    // A route change may have reduced the hold since; never above what was asked.
    existing.quantity <= req.quantity
  );
}

export async function claim(doc: Doc, table: string, req: ClaimRequest, nowMs: number): Promise<ClaimResponse> {
  const invalid = validateClaim(req);
  if (invalid) return { status: 400, error: invalid };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await doc.send(new TransactWriteCommand({ TransactItems: buildClaimTransaction(table, req, nowMs) }));
      const reservation = await getReservation(doc, table, req.requestId);
      return { status: 201, reservation: reservation! };
    } catch (err) {
      const codes = cancellationCodes(err);
      if (!codes) throw err;
      if (codes.includes("TransactionConflict")) {
        // Another transaction touched the same items; retry with the same request id.
        await sleep(50 * 2 ** attempt + Math.random() * 50);
        continue;
      }
      if (codes[1] === "ConditionalCheckFailed") {
        const existing = await getReservation(doc, table, req.requestId);
        if (existing && sameClaim(existing, req)) {
          return { status: 200, reservation: existing, duplicate: true };
        }
        return { status: 409, error: "REQUEST_ID_IN_USE" };
      }
      if (codes[0] === "ConditionalCheckFailed") return { status: 409, error: "INSUFFICIENT_STOCK" };
      if (codes[2] === "ConditionalCheckFailed") return { status: 400, error: "Unknown or closed shelter." };
      if (req.vehicleId && codes[3] === "ConditionalCheckFailed") return { status: 409, error: "VEHICLE_UNAVAILABLE" };
      throw err;
    }
  }
  // Still contended after the retries: nothing was written, so the same request id can be retried.
  return { status: 409, error: "BUSY_RETRY" };
}

function releaseItems(
  table: string,
  r: Reservation,
  reason: "EXPIRED" | "CANCELLED",
  nowMs: number,
  actor: string,
): TransactItems {
  const supply = supplyItemFor(r.item);
  const items: TransactItems = [
    {
      Update: {
        TableName: table,
        Key: keys.reservation(r.requestId),
        UpdateExpression: "SET #s = :to, releasedAt = :now, releaseReason = :reason REMOVE gsi1pk, gsi1sk",
        ConditionExpression:
          reason === "EXPIRED"
            ? "#s = :held AND quantity = :qty AND expiresAt <= :now"
            : "#s = :held AND quantity = :qty",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":to": reason === "EXPIRED" ? "RELEASED" : "CANCELLED",
          ":held": "HELD",
          ":qty": r.quantity,
          ":now": nowMs,
          ":reason": reason,
        },
      },
    },
    {
      Update: {
        TableName: table,
        Key: keys.stock(r.centreId, r.item),
        UpdateExpression: "SET available = available + :q, held = held - :q, version = version + :one",
        ConditionExpression: "held >= :q",
        ExpressionAttributeValues: { ":q": r.quantity, ":one": 1 },
      },
    },
  ];
  if (supply) {
    items.push({
      Update: {
        TableName: table,
        Key: keys.shelter(r.shelterId),
        UpdateExpression: `ADD inbound_${supply} :neg`,
        ExpressionAttributeValues: { ":neg": -r.quantity },
      },
    });
  }
  if (r.vehicleId) {
    items.push({
      Update: {
        TableName: table,
        Key: vehicleKey(r.vehicleId),
        UpdateExpression: "ADD freeSlots :n",
        ExpressionAttributeValues: { ":n": slotsFor(r.item, r.quantity) },
      },
    });
  }
  items.push({ Delete: { TableName: table, Key: keys.allocation(r.shelterId, r.requestId) } });
  items.push(...historyItems(table, r, reason === "EXPIRED" ? "RELEASED" : "CANCELLED", r.quantity, actor, nowMs));
  return items;
}

/**
 * Runs a reservation transition built from `r`. If its condition on the
 * reservation (index 0) fails, the reservation is re-read: when it is still in
 * a state the transition accepts but its quantity changed, the transition is
 * retried with the current record; otherwise `false` (already handled).
 */
async function transition(
  doc: Doc,
  table: string,
  r: Reservation,
  build: (current: Reservation) => TransactItems,
  stillApplies: (current: Reservation) => boolean,
): Promise<boolean> {
  let current = r;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await doc.send(new TransactWriteCommand({ TransactItems: build(current) }));
      return true;
    } catch (err) {
      const codes = cancellationCodes(err);
      if (!codes) throw err;
      if (codes.includes("TransactionConflict")) {
        await sleep(50 * 2 ** attempt + Math.random() * 50);
        continue;
      }
      if (codes[0] !== "ConditionalCheckFailed") throw err;
      const fresh = await getReservation(doc, table, r.requestId);
      if (!fresh || !stillApplies(fresh) || fresh.quantity === current.quantity) return false;
      current = fresh;
    }
  }
  return false;
}

/** Releases one hold. Returns false if it was no longer HELD (already released, collected or cancelled). */
export async function release(
  doc: Doc,
  table: string,
  r: Reservation,
  reason: "EXPIRED" | "CANCELLED",
  nowMs: number,
  actor = "system:hold-expiry",
): Promise<boolean> {
  return transition(
    doc,
    table,
    r,
    (current) => releaseItems(table, current, reason, nowMs, actor),
    (fresh) => fresh.status === "HELD" && (reason !== "EXPIRED" || fresh.expiresAt <= nowMs),
  );
}

/** One page of holds whose expiry has passed, oldest first, from the sparse index. */
export async function findExpiredHolds(
  doc: Doc,
  table: string,
  nowMs: number,
  limit = 100,
  startKey?: Record<string, unknown>,
): Promise<{ holds: Reservation[]; next?: Record<string, unknown> }> {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      IndexName: "gsi1",
      KeyConditionExpression: "gsi1pk = :pk AND gsi1sk <= :now",
      ExpressionAttributeValues: { ":pk": HELD_INDEX_PK, ":now": new Date(nowMs).toISOString() },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return { holds: (res.Items ?? []) as Reservation[], next: res.LastEvaluatedKey };
}

export async function collect(
  doc: Doc,
  table: string,
  r: Reservation,
  nowMs: number,
  actor: string = r.volunteerId,
): Promise<"ok" | "not-held"> {
  const done = await transition(
    doc,
    table,
    r,
    (current) => [
      {
        Update: {
          TableName: table,
          Key: keys.reservation(current.requestId),
          UpdateExpression: "SET #s = :collected, collectedAt = :now REMOVE gsi1pk, gsi1sk",
          ConditionExpression: "#s = :held AND quantity = :qty AND expiresAt > :now",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":collected": "COLLECTED",
            ":held": "HELD",
            ":qty": current.quantity,
            ":now": nowMs,
          },
        },
      },
      {
        Update: {
          TableName: table,
          Key: keys.stock(current.centreId, current.item),
          UpdateExpression: "SET held = held - :q, collected = if_not_exists(collected, :zero) + :q",
          ConditionExpression: "held >= :q",
          ExpressionAttributeValues: { ":q": current.quantity, ":zero": 0 },
        },
      },
      ...historyItems(table, current, "COLLECTED", current.quantity, actor, nowMs),
    ],
    (fresh) => fresh.status === "HELD" && fresh.expiresAt > nowMs,
  );
  return done ? "ok" : "not-held";
}

export type DeliverResult = "ok" | "pin-mismatch" | "not-collected" | "no-pin-set" | "pin-locked";

/**
 * Shelter handover. The PIN is checked against the salted scrypt hash stored
 * on the shelter profile (set by a shelter manager); plain PINs are never
 * stored or logged. Wrong guesses are limited per caller and per shelter
 * (security/pin.ts); a locked-out caller is refused before any check.
 */
export async function deliver(
  doc: Doc,
  table: string,
  r: Reservation,
  givenPin: string,
  nowMs: number,
  actor: string = r.volunteerId,
): Promise<DeliverResult> {
  if (r.status !== "COLLECTED") return "not-collected";
  const shelter = await doc.send(
    new GetCommand({ TableName: table, Key: keys.shelter(r.shelterId), ConsistentRead: true }),
  );
  const expected = shelter.Item?.handoverPinHash;
  if (typeof expected !== "string") return "no-pin-set";
  // The attempt is counted before the (slow) check, so parallel guesses can't
  // all slip past the limit.
  const attempt = await takePinAttempt(doc, table, r.shelterId, actor, nowMs);
  if (!attempt.allowed) return "pin-locked";
  const check = await verifyPin(expected, r.shelterId, givenPin);
  if (!check.ok) {
    return (await settleWrongPin(doc, table, r.shelterId, actor, attempt, nowMs)) ? "pin-locked" : "pin-mismatch";
  }
  await clearPinFailures(doc, table, r.shelterId, actor);
  await refundShelterAttempt(doc, table, r.shelterId);
  if (check.needsRehash) await upgradePinHash(doc, table, r.shelterId, expected, givenPin);

  const supply = supplyItemFor(r.item);
  const items: TransactItems = [
    {
      Update: {
        TableName: table,
        Key: keys.reservation(r.requestId),
        UpdateExpression: "SET #s = :delivered, deliveredAt = :now",
        ConditionExpression: "#s = :collected AND quantity = :qty",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":delivered": "DELIVERED",
          ":collected": "COLLECTED",
          ":qty": r.quantity,
          ":now": nowMs,
        },
      },
    },
    {
      Update: {
        TableName: table,
        Key: keys.stock(r.centreId, r.item),
        UpdateExpression: "SET collected = collected - :q, delivered = if_not_exists(delivered, :zero) + :q",
        ConditionExpression: "collected >= :q",
        ExpressionAttributeValues: { ":q": r.quantity, ":zero": 0 },
      },
    },
  ];
  if (supply) {
    // Handed-over units become shelter stock, so the next engine run sees them.
    // The version bump makes a manager's count update loaded before this
    // delivery fail with 409, instead of overwriting the delivered stock.
    items.push({
      Update: {
        TableName: table,
        Key: keys.shelter(r.shelterId),
        UpdateExpression: `ADD inbound_${supply} :neg, stock_${supply} :q, version :one`,
        ExpressionAttributeValues: { ":neg": -r.quantity, ":q": r.quantity, ":one": 1 },
      },
    });
  }
  if (r.vehicleId) {
    items.push({
      Update: {
        TableName: table,
        Key: vehicleKey(r.vehicleId),
        UpdateExpression: "ADD freeSlots :n",
        ExpressionAttributeValues: { ":n": slotsFor(r.item, r.quantity) },
      },
    });
  }
  items.push({ Delete: { TableName: table, Key: keys.allocation(r.shelterId, r.requestId) } });
  items.push(...historyItems(table, r, "DELIVERED", r.quantity, actor, nowMs));
  try {
    await doc.send(new TransactWriteCommand({ TransactItems: items }));
    return "ok";
  } catch (err) {
    if (cancellationCodes(err)?.[0] === "ConditionalCheckFailed") return "not-collected";
    throw err;
  }
}

/** A volunteer's reservations, newest first. */
/** A volunteer's reservations, newest first, one page at a time. */
export async function reservationsForVolunteerPage(
  doc: Doc,
  table: string,
  volunteerId: string,
  limit = 50,
  startKey?: Record<string, unknown>,
) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": `VOLRES#${volunteerId}` },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  const found = await Promise.all((res.Items ?? []).map((i) => getReservation(doc, table, String(i.requestId))));
  return {
    reservations: found.filter((r): r is Reservation => !!r).toSorted((a, b) => b.heldAt - a.heldAt),
    next: res.LastEvaluatedKey,
  };
}

/** A volunteer's newest reservations (their active ones are always among them). */
export async function reservationsForVolunteer(doc: Doc, table: string, volunteerId: string, limit = 50) {
  return (await reservationsForVolunteerPage(doc, table, volunteerId, limit)).reservations;
}

/** One page of the active reservations (HELD or COLLECTED) allocated to a shelter. */
export async function activeAllocationsPage(
  doc: Doc,
  table: string,
  shelterId: string,
  limit: number,
  startKey?: Record<string, unknown>,
) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :alloc)",
      ExpressionAttributeValues: { ":pk": `SHELTER#${shelterId}`, ":alloc": "ALLOC#" },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  const ids = (res.Items ?? []).map((i) => String(i.requestId));
  const found = await Promise.all(ids.map((id) => getReservation(doc, table, id)));
  return {
    reservations: found.filter((r): r is Reservation => !!r && (r.status === "HELD" || r.status === "COLLECTED")),
    next: res.LastEvaluatedKey as Record<string, string> | undefined,
  };
}

/** Every active reservation allocated to one shelter (internal planning; pages until done). */
export async function activeAllocations(doc: Doc, table: string, shelterId: string) {
  const out: Reservation[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await activeAllocationsPage(doc, table, shelterId, 100, start);
    out.push(...page.reservations);
    start = page.next;
  } while (start);
  return out;
}

/**
 * Applies a confirmed mid-route plan's hold reductions. Each reduction is its
 * own conditional transaction (status = HELD and quantity unchanged), so a
 * hold that was collected or changed in the meantime is reported, not
 * silently overwritten.
 */
export async function reduceHeldReservation(
  doc: Doc,
  table: string,
  r: Reservation,
  toQuantity: number,
  actor: string,
  nowMs: number,
): Promise<"ok" | "changed"> {
  const released = r.quantity - toQuantity;
  if (released <= 0) return "ok";
  const supply = supplyItemFor(r.item);
  const items: TransactItems = [
    {
      Update: {
        TableName: table,
        Key: keys.reservation(r.requestId),
        UpdateExpression: "SET quantity = :to",
        ConditionExpression: "#s = :held AND quantity = :from",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":to": toQuantity, ":held": "HELD", ":from": r.quantity },
      },
    },
    {
      Update: {
        TableName: table,
        Key: keys.stock(r.centreId, r.item),
        UpdateExpression: "SET available = available + :q, held = held - :q, version = version + :one",
        ConditionExpression: "held >= :q",
        ExpressionAttributeValues: { ":q": released, ":one": 1 },
      },
    },
  ];
  if (supply) {
    items.push({
      Update: {
        TableName: table,
        Key: keys.shelter(r.shelterId),
        UpdateExpression: `ADD inbound_${supply} :neg`,
        ExpressionAttributeValues: { ":neg": -released },
      },
    });
  }
  // The van gets back the slots the smaller hold no longer needs; otherwise a
  // later release or delivery refunds only the reduced quantity and the
  // difference is lost from the van for good.
  const slotsBack = r.vehicleId ? slotsFor(r.item, r.quantity) - slotsFor(r.item, toQuantity) : 0;
  if (r.vehicleId && slotsBack > 0) {
    items.push({
      Update: {
        TableName: table,
        Key: vehicleKey(r.vehicleId),
        UpdateExpression: "ADD freeSlots :n",
        ExpressionAttributeValues: { ":n": slotsBack },
      },
    });
  }
  items.push(...historyItems(table, r, "HOLD_REDUCED", released, actor, nowMs));
  try {
    await doc.send(new TransactWriteCommand({ TransactItems: items }));
    return "ok";
  } catch (err) {
    if (cancellationCodes(err)?.[0] === "ConditionalCheckFailed") return "changed";
    throw err;
  }
}

/**
 * Replaces a legacy or weaker PIN hash after a correct PIN, conditional on the
 * hash not having changed meanwhile (a manager may have just set a new PIN).
 */
async function upgradePinHash(doc: Doc, table: string, shelterId: string, old: string, pin: string) {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: keys.shelter(shelterId),
        UpdateExpression: "SET handoverPinHash = :h",
        ConditionExpression: "handoverPinHash = :old",
        ExpressionAttributeValues: { ":h": await hashPin(pin), ":old": old },
      }),
    );
  } catch (err) {
    if ((err as Error)?.name !== "ConditionalCheckFailedException") throw err;
  }
}
