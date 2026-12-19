import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

import { getReservation, vehicleKey } from "../reservations/dynamo-reservations";

import type { Doc } from "../store/dynamo";

/**
 * Delivery vans.
 *
 *   VEHICLE#<id>    PROFILE      label, capacitySlots, freeSlots, status, homeCentreId (gsi1: VEHICLES / <id>)
 *   VEHRES#<id>     RES#<req>    pointer to a reservation carried by this van (written by claim)
 *
 * `freeSlots` is changed only inside reservation transactions (claim takes
 * slots, release and delivery give them back). There is no tracking source,
 * so a van has no position: the API never reports one.
 */
export type VehicleStatus = "AVAILABLE" | "OUT_OF_SERVICE";
export const VEHICLE_STATUSES: readonly VehicleStatus[] = ["AVAILABLE", "OUT_OF_SERVICE"];

export interface VehicleView {
  vehicleId: string;
  label: string;
  status: VehicleStatus;
  capacitySlots: number;
  freeSlots: number;
  homeCentreId: string | null;
  version: number;
  assignments: { requestId: string; status: "HELD" | "COLLECTED"; centreId: string; shelterId: string }[];
  /** Always null: no GPS or telematics feed exists. */
  position: null;
}

const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

async function assignments(doc: Doc, table: string, vehicleId: string): Promise<VehicleView["assignments"]> {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": `VEHRES#${vehicleId}` },
      Limit: 50,
      ScanIndexForward: false,
    }),
  );
  const found = await Promise.all((res.Items ?? []).map((i) => getReservation(doc, table, String(i.requestId))));
  return found
    .filter((r) => !!r && (r.status === "HELD" || r.status === "COLLECTED"))
    .map((r) => ({
      requestId: r!.requestId,
      status: r!.status as "HELD" | "COLLECTED",
      centreId: r!.centreId,
      shelterId: r!.shelterId,
    }));
}

async function toView(doc: Doc, table: string, i: Record<string, unknown>): Promise<VehicleView> {
  const vehicleId = typeof i.vehicleId === "string" ? i.vehicleId : String(i.pk as string).slice("VEHICLE#".length);
  return {
    vehicleId,
    label: typeof i.label === "string" ? i.label : vehicleId,
    status: i.status === "OUT_OF_SERVICE" ? "OUT_OF_SERVICE" : "AVAILABLE",
    capacitySlots: n(i.capacitySlots, n(i.freeSlots)),
    freeSlots: n(i.freeSlots),
    homeCentreId: typeof i.homeCentreId === "string" ? i.homeCentreId : null,
    version: n(i.version),
    assignments: await assignments(doc, table, vehicleId),
    position: null,
  };
}

export async function getVehicle(doc: Doc, table: string, vehicleId: string) {
  const res = await doc.send(new GetCommand({ TableName: table, Key: vehicleKey(vehicleId), ConsistentRead: true }));
  return res.Item ? toView(doc, table, res.Item) : null;
}

export async function listVehicles(
  doc: Doc,
  table: string,
  opts: { limit: number; startKey?: Record<string, string> },
): Promise<{ vehicles: VehicleView[]; next?: Record<string, unknown> }> {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      IndexName: "gsi1",
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": "VEHICLES" },
      Limit: opts.limit,
      ExclusiveStartKey: opts.startKey,
    }),
  );
  const vehicles = await Promise.all((res.Items ?? []).map((i) => toView(doc, table, i)));
  return { vehicles, next: res.LastEvaluatedKey };
}

export async function createVehicle(
  doc: Doc,
  table: string,
  v: { vehicleId: string; label: string; capacitySlots: number; homeCentreId: string | null },
  nowIso: string,
): Promise<"ok" | "exists"> {
  try {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: {
          ...vehicleKey(v.vehicleId),
          vehicleId: v.vehicleId,
          label: v.label,
          capacitySlots: v.capacitySlots,
          freeSlots: v.capacitySlots,
          status: "AVAILABLE",
          homeCentreId: v.homeCentreId,
          version: 0,
          createdAt: nowIso,
          gsi1pk: "VEHICLES",
          gsi1sk: v.vehicleId,
        },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
    return "ok";
  } catch (err) {
    if ((err as Error)?.name === "ConditionalCheckFailedException") return "exists";
    throw err;
  }
}

/** Optimistic: only if the stored version is still `expectedVersion`. */
export async function setVehicleStatus(
  doc: Doc,
  table: string,
  vehicleId: string,
  status: VehicleStatus,
  expectedVersion: number,
  nowIso: string,
): Promise<boolean> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: vehicleKey(vehicleId),
        UpdateExpression: "SET #st = :s, updatedAt = :now, version = version + :one",
        ConditionExpression: "attribute_exists(pk) AND version = :v",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: { ":s": status, ":now": nowIso, ":one": 1, ":v": expectedVersion },
      }),
    );
    return true;
  } catch (err) {
    if ((err as Error)?.name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}
