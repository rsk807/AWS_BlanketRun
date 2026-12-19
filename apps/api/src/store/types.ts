import type { ItemCounts, NeedRecord, UrgencyLevel } from "@blanketrun/domain";

/**
 * Single-table layout in the existing `blanketrun` table (pk / sk, gsi1):
 *
 *   SHELTER#<id>        PROFILE              shelter profile, stock, inbound counters
 *   SHELTER#<id>        NEED#<periodKey>     one cold-wave need record per night
 *   SHELTER#<id>        ALLOC#<requestId>    active reservation for this shelter (pointer)
 *   CENTRE#<id>         ITEM#<itemType>      stock line: available / held / collected / delivered
 *   RES#<requestId>     RES                  reservation (gsi1: HOLD#HELD / expiresAt while held)
 *   FORECAST#<lat,lng>  HOURLY               stored Open-Meteo response (ttl)
 *   RUN#<job>           <hour bucket>        scheduler run marker (ttl)
 *   ROUTECHANGE#<id>    PROPOSAL             mid-route change awaiting confirmation
 *
 * gsi1: SHELTERS / <id> lists shelters; HOLD#HELD / <expiresAt> lets the
 * sweeper find expired holds without a scan.
 */
export const keys = {
  shelter: (id: string) => ({ pk: `SHELTER#${id}`, sk: "PROFILE" }),
  need: (shelterId: string, periodKey: string) => ({ pk: `SHELTER#${shelterId}`, sk: `NEED#${periodKey}` }),
  stock: (centreId: string, item: string) => ({ pk: `CENTRE#${centreId}`, sk: `ITEM#${item}` }),
  reservation: (requestId: string) => ({ pk: `RES#${requestId}`, sk: "RES" }),
  forecast: (cacheKey: string) => ({ pk: `FORECAST#${cacheKey}`, sk: "HOURLY" }),
  run: (job: string, bucket: string) => ({ pk: `RUN#${job}`, sk: bucket }),
  routeChange: (id: string) => ({ pk: `ROUTECHANGE#${id}`, sk: "PROPOSAL" }),
  /** Pointer from a shelter to an active reservation for it (HELD or COLLECTED). */
  allocation: (shelterId: string, requestId: string) => ({ pk: `SHELTER#${shelterId}`, sk: `ALLOC#${requestId}` }),
};

export const SHELTER_INDEX_PK = "SHELTERS";
export const HELD_INDEX_PK = "HOLD#HELD";

export interface ShelterForecastSummary {
  periodKey: string | null;
  minTemperatureC: number | null;
  retrievedAt: string | null;
  origin: string;
  urgency: UrgencyLevel | null;
  status: "OK" | "NO_FORECAST" | "FORECAST_EXPIRED" | "INSUFFICIENT_DATA";
  updatedAt: string;
}

export interface ShelterProfile {
  shelterId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  occupancy: number;
  /** Stock the shelter holds, by engine supply item. */
  stock: ItemCounts;
  /** Reserved or collected for this shelter, not yet handed over. */
  inbound: ItemCounts;
  lastVerifiedAt: string | null;
  version: number;
  forecast?: ShelterForecastSummary;
}

export interface NewShelter {
  shelterId: string;
  name: string;
  district: string;
  latitude: number;
  longitude: number;
  occupancy: number;
}

export interface ShelterRepo {
  list(): Promise<ShelterProfile[]>;
  /** Registers a shelter; "exists" if the id is taken. */
  create(s: NewShelter, nowIso: string): Promise<"ok" | "exists">;
  /** Stores only a hash of the handover PIN. */
  setPinHash(shelterId: string, pinHash: string): Promise<boolean>;
  get(shelterId: string): Promise<ShelterProfile | null>;
  saveForecastSummary(shelterId: string, summary: ShelterForecastSummary): Promise<void>;
  /** Conditional on `expectedVersion`; returns false on a concurrent change. */
  updateCounts(
    shelterId: string,
    counts: { occupancy: number; stock: ItemCounts },
    expectedVersion: number,
    nowIso: string,
  ): Promise<boolean>;
}

export interface NeedRepo {
  get(shelterId: string, periodKey: string): Promise<NeedRecord | null>;
  /** Fails with "exists" if a record for that night is already stored. */
  create(record: NeedRecord): Promise<"ok" | "exists">;
  /** Optimistic write: only if the stored revision is still `expectedRevision`. */
  replace(record: NeedRecord, expectedRevision: number): Promise<"ok" | "conflict">;
}

export interface RunLock {
  /** True for the first caller in this bucket; false if the job already ran. */
  acquire(job: string, bucket: string, ttlSeconds: number): Promise<boolean>;
}

export interface AlertSink {
  publish(subject: string, message: string): Promise<void>;
}
