import { GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import {
  HOLD_MINUTES,
  handoverCodeMatches,
  slotsFor,
  supplyItemFor,
  validateClaim,
  type ClaimRequest,
  type Reservation,
} from "@blanketrun/domain";
import { createHash } from "node:crypto";

import { auditItem, movementItem, type MovementKind } from "../store/records";
import { HELD_INDEX_PK, keys } from "../store/types";

import type { Doc } from "../store/dynamo";

/**
 * Reservation writes. Every change to stock is a single TransactWriteItems
 * call whose conditions make it all-or-nothing:
 *
 *   claim    stock.available >= q  AND  reservation does not exist  AND  shelter exists
 *            (AND vehicle.freeSlots >= slots when a vehicle is named)
 *   release  reservation.status = HELD (AND expiresAt <= now for expiry)
 *   collect  reservation.status = HELD AND expiresAt > now
 *   deliver  reservation.status = COLLECTED, after the shelter PIN matches
 *
 * Because each release is conditional on status = HELD, a hold returns its
 * stock exactly once even if the sweeper and a cancellation race.
 */

type TransactItems = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]>;

export type ClaimResponse =
  | { status: 201; reservation: Reservation }
  | { status: 200; reservation: Reservation; duplicate: true }
  | { status: 409; error: "INSUFFICIENT_STOCK" | "VEHICLE_FULL" | "REQUEST_ID_IN_USE" }
  | { status: 400; error: string };

export const vehicleKey = (id: string) => ({ pk: `VEHICLE#${id}`, sk: "PROFILE" });

export function pinHash(shelterId: string, pin: string) {
  return createHash("sha256").update(`${shelterId}:${pin.trim()}`).digest("hex");
}

function cancellationCodes(err: unknown): (string | undefined)[] | null {
  if ((err as Error)?.name !== "TransactionCanceledException") return null;
  const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
  return reasons.map((r) => r.Code);
}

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
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeValues: supply ? { ":q": req.quantity } : { ":now": new Date(nowMs).toISOString() },
      },
    },
  ];
  if (req.vehicleId) {
    items.push({
      Update: {
        TableName: table,
        Key: vehicleKey(req.vehicleId),
        UpdateExpression: "SET freeSlots = freeSlots - :n",
        ConditionExpression: "freeSlots >= :n",
        ExpressionAttributeValues: { ":n": slotsFor(req.item, req.quantity) },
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
      Item: { pk: `VOLRES#${req.volunteerId}`, sk: `RES#${req.requestId}`, requestId: req.requestId },
    },
  });
  items.push(...historyItems(table, req, "RESERVED", req.quantity, req.volunteerId, nowMs));
  return items;
}

export async function getReservation(doc: Doc, table: string, requestId: string) {
  const res = await doc.send(new GetCommand({ TableName: table, Key: keys.reservation(requestId) }));
  return (res.Item as Reservation | undefined) ?? null;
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
        if (existing && existing.volunteerId === req.volunteerId) {
          return { status: 200, reservation: existing, duplicate: true };
        }
        return { status: 409, error: "REQUEST_ID_IN_USE" };
      }
      if (codes[0] === "ConditionalCheckFailed") return { status: 409, error: "INSUFFICIENT_STOCK" };
      if (codes[2] === "ConditionalCheckFailed") return { status: 400, error: "Unknown shelter." };
      if (codes[3] === "ConditionalCheckFailed") return { status: 409, error: "VEHICLE_FULL" };
      throw err;
    }
  }
  return { status: 409, error: "INSUFFICIENT_STOCK" };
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
        ConditionExpression: reason === "EXPIRED" ? "#s = :held AND expiresAt <= :now" : "#s = :held",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":to": reason === "EXPIRED" ? "RELEASED" : "CANCELLED",
          ":held": "HELD",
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

/** Releases one hold. Returns false if it was no longer HELD (already released, collected or cancelled). */
export async function release(
  doc: Doc,
  table: string,
  r: Reservation,
  reason: "EXPIRED" | "CANCELLED",
  nowMs: number,
  actor = "system:hold-expiry",
): Promise<boolean> {
  try {
    await doc.send(new TransactWriteCommand({ TransactItems: releaseItems(table, r, reason, nowMs, actor) }));
    return true;
  } catch (err) {
    const codes = cancellationCodes(err);
    if (codes?.[0] === "ConditionalCheckFailed") return false;
    throw err;
  }
}

/** Holds whose expiry has passed, oldest first, from the sparse index. */
export async function findExpiredHolds(doc: Doc, table: string, nowMs: number, limit = 100) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      IndexName: "gsi1",
      KeyConditionExpression: "gsi1pk = :pk AND gsi1sk <= :now",
      ExpressionAttributeValues: { ":pk": HELD_INDEX_PK, ":now": new Date(nowMs).toISOString() },
      Limit: limit,
    }),
  );
  return (res.Items ?? []) as Reservation[];
}

export async function collect(
  doc: Doc,
  table: string,
  r: Reservation,
  nowMs: number,
  actor: string = r.volunteerId,
): Promise<"ok" | "not-held"> {
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: table,
              Key: keys.reservation(r.requestId),
              UpdateExpression: "SET #s = :collected, collectedAt = :now REMOVE gsi1pk, gsi1sk",
              ConditionExpression: "#s = :held AND expiresAt > :now",
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: { ":collected": "COLLECTED", ":held": "HELD", ":now": nowMs },
            },
          },
          {
            Update: {
              TableName: table,
              Key: keys.stock(r.centreId, r.item),
              UpdateExpression: "SET held = held - :q, collected = if_not_exists(collected, :zero) + :q",
              ConditionExpression: "held >= :q",
              ExpressionAttributeValues: { ":q": r.quantity, ":zero": 0 },
            },
          },
          ...historyItems(table, r, "COLLECTED", r.quantity, actor, nowMs),
        ],
      }),
    );
    return "ok";
  } catch (err) {
    if (cancellationCodes(err)?.[0] === "ConditionalCheckFailed") return "not-held";
    throw err;
  }
}

/**
 * Shelter handover. The PIN is checked against the hash stored on the shelter
 * profile (set by a shelter manager); plain PINs are never stored.
 */
export async function deliver(
  doc: Doc,
  table: string,
  r: Reservation,
  givenPin: string,
  nowMs: number,
  actor: string = r.volunteerId,
): Promise<"ok" | "pin-mismatch" | "not-collected" | "no-pin-set"> {
  const shelter = await doc.send(new GetCommand({ TableName: table, Key: keys.shelter(r.shelterId) }));
  const expected = shelter.Item?.handoverPinHash;
  if (typeof expected !== "string") return "no-pin-set";
  if (!handoverCodeMatches(expected, pinHash(r.shelterId, givenPin))) return "pin-mismatch";

  const supply = supplyItemFor(r.item);
  const items: TransactItems = [
    {
      Update: {
        TableName: table,
        Key: keys.reservation(r.requestId),
        UpdateExpression: "SET #s = :delivered, deliveredAt = :now",
        ConditionExpression: "#s = :collected",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":delivered": "DELIVERED", ":collected": "COLLECTED", ":now": nowMs },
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
    items.push({
      Update: {
        TableName: table,
        Key: keys.shelter(r.shelterId),
        UpdateExpression: `ADD inbound_${supply} :neg, stock_${supply} :q`,
        ExpressionAttributeValues: { ":neg": -r.quantity, ":q": r.quantity },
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
export async function reservationsForVolunteer(doc: Doc, table: string, volunteerId: string, limit = 50) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": `VOLRES#${volunteerId}` },
      Limit: limit,
    }),
  );
  const found = await Promise.all((res.Items ?? []).map((i) => getReservation(doc, table, String(i.requestId))));
  return found.filter((r): r is Reservation => !!r).toSorted((a, b) => b.heldAt - a.heldAt);
}

/** Active reservations (HELD or COLLECTED) allocated to a shelter. */
export async function activeAllocations(doc: Doc, table: string, shelterId: string) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :alloc)",
      ExpressionAttributeValues: { ":pk": `SHELTER#${shelterId}`, ":alloc": "ALLOC#" },
    }),
  );
  const ids = (res.Items ?? []).map((i) => String(i.requestId));
  const found = await Promise.all(ids.map((id) => getReservation(doc, table, id)));
  return found.filter((r): r is Reservation => !!r && (r.status === "HELD" || r.status === "COLLECTED"));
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
  items.push(...historyItems(table, r, "HOLD_REDUCED", released, actor, nowMs));
  try {
    await doc.send(new TransactWriteCommand({ TransactItems: items }));
    return "ok";
  } catch (err) {
    if (cancellationCodes(err)?.[0] === "ConditionalCheckFailed") return "changed";
    throw err;
  }
}
