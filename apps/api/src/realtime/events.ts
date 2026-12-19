import { unmarshall } from "@aws-sdk/util-dynamodb";

import type { AttributeValue as StreamAttributeValue, DynamoDBRecord } from "aws-lambda";

/**
 * Live-update events for the village and dashboards, derived from DynamoDB
 * stream records. The stream only carries committed writes, so an event is
 * never published for a change that failed: the stream is the outbox.
 *
 * Payloads are allowlisted field by field. They carry ids, counts and
 * statuses that every signed-in role can already read through the API, and
 * nothing else: no names, emails, PIN hashes, donor references, actors or
 * volunteer ids. Clients treat an event as "this record changed" and re-read
 * through the API (which applies each caller's scope) when they need more.
 */
export type VillageEventType =
  | "shelter.updated"
  | "demand.updated"
  | "centre.updated"
  | "inventory.updated"
  | "reservation.updated"
  | "vehicle.updated"
  | "volunteers.changed";

export interface VillageEvent {
  type: VillageEventType;
  /** Stable id of the changed record (shelterId, centreId, requestId, vehicleId); "" for volunteers.changed. */
  id: string;
  /** Change time from the stream (ISO). */
  at: string;
  data: Record<string, unknown>;
}

export const CHANNEL: Record<VillageEventType, string> = {
  "shelter.updated": "/village/shelters",
  "demand.updated": "/village/demand",
  "centre.updated": "/village/centres",
  "inventory.updated": "/village/inventory",
  "reservation.updated": "/village/reservations",
  "vehicle.updated": "/village/vehicles",
  "volunteers.changed": "/village/volunteers",
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : null);

function image(record: DynamoDBRecord): Record<string, unknown> | null {
  const raw = record.eventName === "REMOVE" ? record.dynamodb?.OldImage : record.dynamodb?.NewImage;
  if (!raw) return null;
  return unmarshall(raw as Record<string, StreamAttributeValue> as never);
}

/** The event for one stream record, or null if the record is not something clients follow. */
export function eventFromRecord(record: DynamoDBRecord): VillageEvent | null {
  const item = image(record);
  if (!item) return null;
  const pk = typeof item.pk === "string" ? item.pk : "";
  const sk = typeof item.sk === "string" ? item.sk : "";
  const removed = record.eventName === "REMOVE";
  const seconds = record.dynamodb?.ApproximateCreationDateTime;
  const at = new Date(typeof seconds === "number" ? seconds * 1000 : Date.now()).toISOString();
  const [kind, ...rest] = pk.split("#");
  const id = rest.join("#");

  if (kind === "SHELTER" && sk === "PROFILE") {
    const forecast = (item.forecast ?? {}) as Record<string, unknown>;
    return {
      type: "shelter.updated",
      id,
      at,
      data: removed
        ? { removed: true }
        : {
            version: num(item.version),
            occupancy: num(item.occupancy),
            capacity: typeof item.capacity === "number" ? item.capacity : null,
            active: item.active !== false,
            stock: { BLANKET: num(item.stock_BLANKET), JACKET: num(item.stock_JACKET) },
            inbound: { BLANKET: num(item.inbound_BLANKET), JACKET: num(item.inbound_JACKET) },
            forecastStatus: str(forecast.status),
            urgency: str(forecast.urgency),
          },
    };
  }
  if (kind === "SHELTER" && sk.startsWith("NEED#")) {
    const need = (item.record ?? {}) as Record<string, unknown>;
    return {
      type: "demand.updated",
      id,
      at,
      data: { periodKey: sk.slice("NEED#".length), revision: num(item.revision), urgency: str(need.urgency) },
    };
  }
  if (kind === "CENTRE" && sk === "PROFILE") {
    return { type: "centre.updated", id, at, data: removed ? { removed: true } : { active: item.active !== false } };
  }
  if (kind === "CENTRE" && sk.startsWith("ITEM#")) {
    return {
      type: "inventory.updated",
      id,
      at,
      data: {
        item: sk.slice("ITEM#".length),
        available: num(item.available),
        held: num(item.held),
        collected: num(item.collected),
        delivered: num(item.delivered),
        version: num(item.version),
      },
    };
  }
  if (kind === "RES" && sk === "RES") {
    return {
      type: "reservation.updated",
      id,
      at,
      data: {
        status: str(item.status),
        centreId: str(item.centreId),
        shelterId: str(item.shelterId),
        item: str(item.item),
        quantity: num(item.quantity),
        vehicleId: str(item.vehicleId),
      },
    };
  }
  if (kind === "VEHICLE" && sk === "PROFILE") {
    return {
      type: "vehicle.updated",
      id,
      at,
      data: removed
        ? { removed: true }
        : {
            status: item.status === "OUT_OF_SERVICE" ? "OUT_OF_SERVICE" : "AVAILABLE",
            freeSlots: num(item.freeSlots),
            capacitySlots: num(item.capacitySlots),
            version: num(item.version),
          },
    };
  }
  // A volunteer's profile changed (approved, suspended, invited). No id or
  // name is published: clients re-read /v1/volunteers, which applies their scope.
  if (kind === "USER" && sk === "PROFILE" && item.role === "VOLUNTEER") {
    return { type: "volunteers.changed", id: "", at, data: {} };
  }
  return null;
}
