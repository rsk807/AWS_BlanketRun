import { PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";

import type { Doc } from "./dynamo";

/**
 * Append-only history, written in the same transaction as the change it
 * describes, so a stock change can never happen without its record:
 *
 *   CENTRE#<id>        MOVE#<iso>#<ref>#<kind>   inventory movement
 *   AUDIT#<yyyy-mm-dd> <iso>#<ref>#<action>      who did what, to which id
 *
 * Audit records hold ids and counts only: no names, emails, phone numbers or
 * locations of people. Each record has a TTL (movements 400 days, audit 400
 * days) so the table doesn't grow without bound.
 */
export type MovementKind =
  | "INTAKE_ACCEPTED"
  | "RESERVED"
  | "RELEASED"
  | "CANCELLED"
  | "COLLECTED"
  | "DELIVERED"
  | "HOLD_REDUCED";

const RETAIN_SECONDS = 400 * 24 * 3600;

export function movementItem(
  table: string,
  m: {
    centreId: string;
    item: string;
    kind: MovementKind;
    quantity: number;
    ref: string;
    actor: string;
    nowMs: number;
  },
) {
  const iso = new Date(m.nowMs).toISOString();
  return {
    Put: {
      TableName: table,
      Item: {
        pk: `CENTRE#${m.centreId}`,
        sk: `MOVE#${iso}#${m.ref}#${m.kind}`,
        type: "MOVEMENT",
        centreId: m.centreId,
        item: m.item,
        kind: m.kind,
        quantity: m.quantity,
        ref: m.ref,
        actor: m.actor,
        at: iso,
        ttl: Math.floor(m.nowMs / 1000) + RETAIN_SECONDS,
      },
      ConditionExpression: "attribute_not_exists(pk)",
    },
  };
}

export function auditItem(
  table: string,
  a: { actor: string; action: string; target: string; ref: string; nowMs: number; detail?: Record<string, unknown> },
) {
  const iso = new Date(a.nowMs).toISOString();
  return {
    Put: {
      TableName: table,
      Item: {
        pk: `AUDIT#${iso.slice(0, 10)}`,
        sk: `${iso}#${a.ref}#${a.action}`,
        type: "AUDIT",
        actor: a.actor,
        action: a.action,
        target: a.target,
        ref: a.ref,
        at: iso,
        detail: a.detail ?? {},
        ttl: Math.floor(a.nowMs / 1000) + RETAIN_SECONDS,
      },
      ConditionExpression: "attribute_not_exists(pk)",
    },
  };
}

/** Writes an audit record on its own, for changes that are not part of a stock transaction. */
export async function writeAudit(doc: Doc, table: string, a: Parameters<typeof auditItem>[1]) {
  await doc.send(new PutCommand(auditItem(table, a).Put));
}

export async function listMovements(
  doc: Doc,
  table: string,
  centreId: string,
  limit = 100,
  startKey?: Record<string, unknown>,
) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :m)",
      ExpressionAttributeValues: { ":pk": `CENTRE#${centreId}`, ":m": "MOVE#" },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return { movements: res.Items ?? [], next: res.LastEvaluatedKey };
}

export async function listAudit(doc: Doc, table: string, day: string, limit = 100, startKey?: Record<string, unknown>) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": `AUDIT#${day}` },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return { events: res.Items ?? [], next: res.LastEvaluatedKey };
}
