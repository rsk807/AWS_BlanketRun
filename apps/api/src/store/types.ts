import type { WriteGuard } from "./lease-lock";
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
 *   RUN#<job>           <bucket>             scheduled run record: status, attempts, failures (ttl)
 *   LOCK#<name>         LOCK                 lease lock for a scheduled job (see lease-lock.ts)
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
  /** Set at registration; null for shelters registered without one. */
  district: string | null;
  /** Beds or sleeping places, set by the shelter or an admin; null until someone records it. */
  capacity: number | null;
  /** False when the shelter is closed: it takes no new deliveries. */
  active: boolean;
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
  capacity?: number | null;
}

export interface ShelterRepo {
  list(): Promise<ShelterProfile[]>;
  /** Registers a shelter; "exists" if the id is taken. */
  create(s: NewShelter, nowIso: string): Promise<"ok" | "exists">;
  /** Stores only a hash of the handover PIN. */
  setPinHash(shelterId: string, pinHash: string): Promise<boolean>;
  get(shelterId: string): Promise<ShelterProfile | null>;
  /** With a guard, the write commits only while the job's lease is current. */
  saveForecastSummary(shelterId: string, summary: ShelterForecastSummary, guard?: WriteGuard): Promise<void>;
  /** Capacity, district or open/closed. Conditional on `expectedVersion`; false on a concurrent change. */
  updateProfile(
    shelterId: string,
    patch: { capacity?: number | null; district?: string; active?: boolean },
    expectedVersion: number,
    nowIso: string,
  ): Promise<boolean>;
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
  /** Fails with "exists" if a record for that night is already stored. With a guard, fenced by the lease. */
  create(record: NeedRecord, guard?: WriteGuard): Promise<"ok" | "exists">;
  /** Optimistic write: only if the stored revision is still `expectedRevision`. With a guard, fenced by the lease. */
  replace(record: NeedRecord, expectedRevision: number, guard?: WriteGuard): Promise<"ok" | "conflict">;
}

export type RunStatus = "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED";

export interface RunRecord {
  job: string;
  bucket: string;
  status: RunStatus;
  attempts: number;
  startedAt: string;
  finishedAt?: string;
  summary?: Record<string, unknown>;
  /** Short, non-personal failure reasons (ids and error names). */
  failures?: string[];
}

/**
 * What a scheduled job did, per bucket (an hour for the cold-wave run, a night
 * for its alert). Only SUCCEEDED makes a repeat delivery a no-op; RUNNING
 * (crashed), PARTIAL and FAILED runs are retried.
 */
export interface RunLog {
  get(job: string, bucket: string): Promise<RunRecord | null>;
  begin(job: string, bucket: string, nowIso: string, guard?: WriteGuard): Promise<void>;
  finish(
    job: string,
    bucket: string,
    outcome: { status: Exclude<RunStatus, "RUNNING">; summary?: Record<string, unknown>; failures?: string[] },
    nowIso: string,
    guard?: WriteGuard,
  ): Promise<void>;
}

export interface AlertSink {
  publish(subject: string, message: string): Promise<void>;
}
