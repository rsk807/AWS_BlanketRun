import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

import { auditItem, movementItem } from "../store/records";
import { keys } from "../store/types";

import type { Doc } from "../store/dynamo";

/**
 * Donations and intake.
 *
 *   CENTRE#<id>   PROFILE          centre (gsi1: CENTRES / <id>)
 *   CENTRE#<id>   INTAKE#<id>      donation batch (gsi1: INTAKE#PENDING / createdAt while pending)
 *   CENTRE#<id>   ITEM#<type>      stock line (see reservations)
 *
 * A donation is recorded as PENDING and adds nothing to available stock. Only
 * processing the batch (a quality check) moves accepted units into
 * `available`, in one transaction conditioned on the batch still being
 * PENDING, so a batch can never be counted twice.
 */
export const DONATION_ITEMS = ["THERMAL_BLANKET", "WINTER_COAT", "SLEEPING_BAG"] as const;
export type DonationItem = (typeof DONATION_ITEMS)[number];
export const isDonationItem = (v: unknown): v is DonationItem =>
  typeof v === "string" && (DONATION_ITEMS as readonly string[]).includes(v);

export interface IntakeBatch {
  centreId: string;
  intakeId: string;
  item: DonationItem;
  quantity: number;
  donorRef: string;
  status: "PENDING" | "PROCESSED";
  createdAt: string;
  createdBy: string;
  accepted?: number;
  rejected?: number;
  reasons?: string[];
  /** Garment size recorded at quality check, when given. */
  garmentSize?: GarmentSize;
}

export const GARMENT_SIZES = ["ADULT", "CHILD", "MIXED"] as const;
export type GarmentSize = (typeof GARMENT_SIZES)[number];
export const isGarmentSize = (v: unknown): v is GarmentSize => GARMENT_SIZES.includes(v as GarmentSize);

export interface CentreProfile {
  centreId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
}

const intakeKey = (centreId: string, intakeId: string) => ({ pk: `CENTRE#${centreId}`, sk: `INTAKE#${intakeId}` });

function isCondition(err: unknown) {
  const n = (err as Error)?.name;
  return n === "ConditionalCheckFailedException" || n === "TransactionCanceledException";
}

export async function getCentre(doc: Doc, table: string, centreId: string): Promise<CentreProfile | null> {
  const res = await doc.send(new GetCommand({ TableName: table, Key: { pk: `CENTRE#${centreId}`, sk: "PROFILE" } }));
  const i = res.Item;
  if (!i) return null;
  return {
    centreId,
    name: String(i.name ?? centreId),
    latitude: typeof i.latitude === "number" ? i.latitude : null,
    longitude: typeof i.longitude === "number" ? i.longitude : null,
    active: i.active !== false,
  };
}

export async function listCentres(doc: Doc, table: string): Promise<CentreProfile[]> {
  const items: Record<string, unknown>[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new QueryCommand({
        TableName: table,
        IndexName: "gsi1",
        KeyConditionExpression: "gsi1pk = :pk",
        ExpressionAttributeValues: { ":pk": "CENTRES" },
        ExclusiveStartKey: startKey,
      }),
    );
    items.push(...(page.Items ?? []));
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return items.map((i) => ({
    centreId: String(i.centreId),
    name: String(i.name ?? i.centreId),
    latitude: typeof i.latitude === "number" ? i.latitude : null,
    longitude: typeof i.longitude === "number" ? i.longitude : null,
    active: i.active !== false,
  }));
}

export async function centreStock(doc: Doc, table: string, centreId: string) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :item)",
      ExpressionAttributeValues: { ":pk": `CENTRE#${centreId}`, ":item": "ITEM#" },
    }),
  );
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return (res.Items ?? []).map((i) => ({
    item: String(i.sk).slice("ITEM#".length),
    available: n(i.available),
    held: n(i.held),
    collected: n(i.collected),
    delivered: n(i.delivered),
    version: n(i.version),
  }));
}

export type RecordDonationResult =
  | { status: 201; batch: IntakeBatch }
  | { status: 200; batch: IntakeBatch; duplicate: true }
  | { status: 409; error: "REQUEST_ID_IN_USE" }
  | { status: 400 | 404; error: string };

/** Idempotent on intakeId: a retry with the same content returns the original batch. */
export async function recordDonation(
  doc: Doc,
  table: string,
  input: { centreId: string; intakeId: string; item: DonationItem; quantity: number; donorRef: string; actor: string },
  nowMs: number,
): Promise<RecordDonationResult> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 5000) {
    return { status: 400, error: "Quantity must be a whole number from 1 to 5000." };
  }
  const centre = await getCentre(doc, table, input.centreId);
  if (!centre || !centre.active) return { status: 404, error: "Unknown collection centre." };
  const iso = new Date(nowMs).toISOString();
  const batch: IntakeBatch = {
    centreId: input.centreId,
    intakeId: input.intakeId,
    item: input.item,
    quantity: input.quantity,
    donorRef: input.donorRef.trim().slice(0, 80) || "Walk-in donor",
    status: "PENDING",
    createdAt: iso,
    createdBy: input.actor,
  };
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: table,
              Item: {
                ...intakeKey(input.centreId, input.intakeId),
                ...batch,
                gsi1pk: "INTAKE#PENDING",
                gsi1sk: iso,
              },
              ConditionExpression: "attribute_not_exists(pk)",
            },
          },
          auditItem(table, {
            actor: input.actor,
            action: "donation.record",
            target: `CENTRE#${input.centreId}`,
            ref: input.intakeId,
            nowMs,
            detail: { item: input.item, quantity: input.quantity },
          }),
        ],
      }),
    );
    return { status: 201, batch };
  } catch (err) {
    if (!isCondition(err)) throw err;
    const existing = await getIntake(doc, table, input.centreId, input.intakeId);
    if (existing && existing.item === input.item && existing.quantity === input.quantity) {
      return { status: 200, batch: existing, duplicate: true };
    }
    return { status: 409, error: "REQUEST_ID_IN_USE" };
  }
}

export async function getIntake(doc: Doc, table: string, centreId: string, intakeId: string) {
  const res = await doc.send(new GetCommand({ TableName: table, Key: intakeKey(centreId, intakeId) }));
  return (res.Item as IntakeBatch | undefined) ?? null;
}

export async function listIntake(
  doc: Doc,
  table: string,
  centreId: string,
  limit = 50,
  startKey?: Record<string, unknown>,
) {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :i)",
      ExpressionAttributeValues: { ":pk": `CENTRE#${centreId}`, ":i": "INTAKE#" },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return { intake: (res.Items ?? []) as IntakeBatch[], next: res.LastEvaluatedKey };
}

export type ProcessIntakeResult =
  | { status: 200; accepted: number; rejected: number }
  | { status: 400 | 404; error: string }
  | { status: 409; error: "ALREADY_PROCESSED" };

/**
 * Quality check for one batch: `accepted + rejected` must equal the batch
 * quantity. Accepted units become available in the same transaction that
 * marks the batch processed.
 */
export async function processIntake(
  doc: Doc,
  table: string,
  input: {
    centreId: string;
    intakeId: string;
    accepted: number;
    rejected: number;
    reasons: string[];
    size?: GarmentSize;
    actor: string;
  },
  nowMs: number,
): Promise<ProcessIntakeResult> {
  const batch = await getIntake(doc, table, input.centreId, input.intakeId);
  if (!batch) return { status: 404, error: "Unknown donation batch." };
  if (batch.status !== "PENDING") return { status: 409, error: "ALREADY_PROCESSED" };
  const { accepted, rejected } = input;
  if (!Number.isInteger(accepted) || !Number.isInteger(rejected) || accepted < 0 || rejected < 0) {
    return { status: 400, error: "Accepted and rejected must be whole numbers." };
  }
  if (accepted + rejected !== batch.quantity) {
    return { status: 400, error: `Accepted and rejected must add up to ${batch.quantity}.` };
  }
  if (rejected > 0 && input.reasons.length === 0) return { status: 400, error: "Give a reason for rejected items." };
  const iso = new Date(nowMs).toISOString();
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: table,
              Key: intakeKey(input.centreId, input.intakeId),
              UpdateExpression:
                "SET #s = :done, accepted = :a, rejected = :r, reasons = :why, garmentSize = :size, processedAt = :now, processedBy = :by REMOVE gsi1pk, gsi1sk",
              ConditionExpression: "#s = :pending",
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: {
                ":done": "PROCESSED",
                ":pending": "PENDING",
                ":a": accepted,
                ":r": rejected,
                ":why": input.reasons.slice(0, 5).map((x) => x.slice(0, 80)),
                ":size": input.size ?? "MIXED",
                ":now": iso,
                ":by": input.actor,
              },
            },
          },
          {
            Update: {
              TableName: table,
              Key: keys.stock(input.centreId, batch.item),
              // Creates the stock line on first intake, with every counter present
              // so later conditions such as `held >= :q` can be evaluated.
              UpdateExpression:
                "SET available = if_not_exists(available, :zero) + :a, held = if_not_exists(held, :zero), collected = if_not_exists(collected, :zero), delivered = if_not_exists(delivered, :zero), version = if_not_exists(version, :zero) + :one, updatedAt = :now",
              ExpressionAttributeValues: { ":a": accepted, ":zero": 0, ":one": 1, ":now": iso },
            },
          },
          movementItem(table, {
            centreId: input.centreId,
            item: batch.item,
            kind: "INTAKE_ACCEPTED",
            quantity: accepted,
            ref: input.intakeId,
            actor: input.actor,
            nowMs,
          }),
          auditItem(table, {
            actor: input.actor,
            action: "intake.process",
            target: `CENTRE#${input.centreId}`,
            ref: input.intakeId,
            nowMs,
            detail: { item: batch.item, accepted, rejected },
          }),
        ],
      }),
    );
    return { status: 200, accepted, rejected };
  } catch (err) {
    if (isCondition(err)) return { status: 409, error: "ALREADY_PROCESSED" };
    throw err;
  }
}

/** Registers a centre (admin). "exists" if the id is taken: never overwrites. */
export async function createCentre(doc: Doc, table: string, c: CentreProfile): Promise<"ok" | "exists"> {
  try {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: { pk: `CENTRE#${c.centreId}`, sk: "PROFILE", ...c, gsi1pk: "CENTRES", gsi1sk: c.centreId },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
    return "ok";
  } catch (err) {
    if (isCondition(err)) return "exists";
    throw err;
  }
}
