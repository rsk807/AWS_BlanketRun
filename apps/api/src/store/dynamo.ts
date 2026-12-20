import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

import { LeaseLostError, cancellationCodes, type WriteGuard } from "./lease-lock";
import {
  SHELTER_INDEX_PK,
  keys,
  type NeedRepo,
  type RunLog,
  type RunRecord,
  type ShelterForecastSummary,
  type ShelterProfile,
  type ShelterRepo,
} from "./types";

import type { ForecastStore } from "../forecast/open-meteo";
import type { ForecastSnapshot, NeedRecord } from "@blanketrun/domain";

export function documentClient() {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

export type Doc = ReturnType<typeof documentClient>;

function isConditionFailure(err: unknown) {
  return err instanceof ConditionalCheckFailedException || (err as Error)?.name === "ConditionalCheckFailedException";
}

const nowEpoch = () => Math.floor(Date.now() / 1000);

type WriteOp =
  | { Put: NonNullable<ConstructorParameters<typeof PutCommand>[0]> }
  | { Update: NonNullable<ConstructorParameters<typeof UpdateCommand>[0]> };

/**
 * One conditional write, optionally fenced by a job's lease. Without a guard
 * it is a plain Put/Update. With one, it is a two-item transaction (lease
 * check first), so a worker that lost its lease cannot commit.
 * Returns false when the write's own condition failed; throws LeaseLostError
 * when the lease check failed.
 */
/**
 * A fenced write's transaction also checks the job's lock item, and a job
 * writes several shelters at once, so sibling transactions can collide on
 * that shared item ("TransactionConflict"; seen live 2026-12-20). That is
 * contention, not a lost lease: retry with jitter, re-checking the guard each
 * time. Exported for tests.
 */
export const GUARD_CONFLICT_RETRIES = 5;
export let guardConflictDelay = (attempt: number) => 40 * 2 ** attempt + Math.random() * 60;
export function setGuardConflictDelayForTests(fn: (attempt: number) => number) {
  guardConflictDelay = fn;
}

export async function conditionalWrite(doc: Doc, op: WriteOp, guard?: WriteGuard): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await conditionalWriteOnce(doc, op, guard);
    } catch (err) {
      const codes = guard ? cancellationCodes(err) : null;
      const contention = !!codes && codes.includes("TransactionConflict") && !codes.includes("ConditionalCheckFailed");
      if (!contention || attempt >= GUARD_CONFLICT_RETRIES) throw err;
      await new Promise((r) => setTimeout(r, guardConflictDelay(attempt)));
    }
  }
}

async function conditionalWriteOnce(doc: Doc, op: WriteOp, guard?: WriteGuard): Promise<boolean> {
  try {
    if (!guard) {
      if ("Put" in op) await doc.send(new PutCommand(op.Put));
      else await doc.send(new UpdateCommand(op.Update));
      return true;
    }
    await doc.send(new TransactWriteCommand({ TransactItems: [guard, op] as never }));
    return true;
  } catch (err) {
    if (!guard) {
      if (isConditionFailure(err)) return false;
      throw err;
    }
    const codes = cancellationCodes(err);
    if (codes?.[0] === "ConditionalCheckFailed") {
      throw new LeaseLostError(guard.ConditionCheck.Key.pk.slice("LOCK#".length), "a fenced write was refused");
    }
    if (codes?.[1] === "ConditionalCheckFailed") return false;
    throw err;
  }
}

function toProfile(item: Record<string, unknown>): ShelterProfile {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    shelterId: String(item.shelterId),
    name: String(item.name ?? item.shelterId),
    district: typeof item.district === "string" && item.district ? item.district : null,
    capacity:
      typeof item.capacity === "number" && Number.isInteger(item.capacity) && item.capacity > 0 ? item.capacity : null,
    active: item.active !== false,
    latitude: typeof item.latitude === "number" ? item.latitude : null,
    longitude: typeof item.longitude === "number" ? item.longitude : null,
    occupancy: n(item.occupancy),
    stock: { BLANKET: n(item.stock_BLANKET), JACKET: n(item.stock_JACKET) },
    inbound: { BLANKET: n(item.inbound_BLANKET), JACKET: n(item.inbound_JACKET) },
    lastVerifiedAt: typeof item.lastVerifiedAt === "string" ? item.lastVerifiedAt : null,
    version: n(item.version),
    forecast: item.forecast as ShelterForecastSummary | undefined,
  };
}

export function dynamoShelterRepo(doc: Doc, table: string): ShelterRepo {
  return {
    async list() {
      const out: ShelterProfile[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const page = await doc.send(
          new QueryCommand({
            TableName: table,
            IndexName: "gsi1",
            KeyConditionExpression: "gsi1pk = :pk",
            ExpressionAttributeValues: { ":pk": SHELTER_INDEX_PK },
            ExclusiveStartKey: startKey,
          }),
        );
        for (const item of page.Items ?? []) out.push(toProfile(item));
        startKey = page.LastEvaluatedKey;
      } while (startKey);
      return out;
    },
    async get(shelterId) {
      const res = await doc.send(new GetCommand({ TableName: table, Key: keys.shelter(shelterId) }));
      return res.Item ? toProfile(res.Item) : null;
    },
    async create(s, nowIso) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: {
              ...keys.shelter(s.shelterId),
              ...s,
              capacity: s.capacity ?? undefined,
              active: true,
              stock_BLANKET: 0,
              stock_JACKET: 0,
              inbound_BLANKET: 0,
              inbound_JACKET: 0,
              version: 0,
              createdAt: nowIso,
              gsi1pk: SHELTER_INDEX_PK,
              gsi1sk: s.shelterId,
            },
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
        return "ok";
      } catch (err) {
        if (isConditionFailure(err)) return "exists";
        throw err;
      }
    },
    async setPinHash(shelterId, pinHash) {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: keys.shelter(shelterId),
            UpdateExpression: "SET handoverPinHash = :h",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeValues: { ":h": pinHash },
          }),
        );
        return true;
      } catch (err) {
        if (isConditionFailure(err)) return false;
        throw err;
      }
    },
    async saveForecastSummary(shelterId, summary, guard) {
      const written = await conditionalWrite(
        doc,
        {
          Update: {
            TableName: table,
            Key: keys.shelter(shelterId),
            UpdateExpression: "SET forecast = :f",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeValues: { ":f": summary },
          },
        },
        guard,
      );
      if (!written) throw new Error(`Shelter ${shelterId} no longer exists`);
    },
    async updateProfile(shelterId, patch, expectedVersion, nowIso) {
      const set = ["updatedAt = :now", "version = version + :one"];
      const remove: string[] = [];
      const values: Record<string, unknown> = { ":now": nowIso, ":one": 1, ":v": expectedVersion };
      if (patch.capacity !== undefined) {
        if (patch.capacity === null) remove.push("capacity");
        else {
          set.push("capacity = :cap");
          values[":cap"] = patch.capacity;
        }
      }
      if (patch.district !== undefined) {
        set.push("district = :district");
        values[":district"] = patch.district;
      }
      if (patch.active !== undefined) {
        set.push("active = :active");
        values[":active"] = patch.active;
      }
      try {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: keys.shelter(shelterId),
            UpdateExpression: `SET ${set.join(", ")}${remove.length ? ` REMOVE ${remove.join(", ")}` : ""}`,
            ConditionExpression: "attribute_exists(pk) AND version = :v",
            ExpressionAttributeValues: values,
          }),
        );
        return true;
      } catch (err) {
        if (isConditionFailure(err)) return false;
        throw err;
      }
    },
    async updateCounts(shelterId, counts, expectedVersion, nowIso) {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: keys.shelter(shelterId),
            UpdateExpression:
              "SET occupancy = :o, stock_BLANKET = :b, stock_JACKET = :j, lastVerifiedAt = :now, version = version + :one",
            ConditionExpression: "version = :v",
            ExpressionAttributeValues: {
              ":o": counts.occupancy,
              ":b": counts.stock.BLANKET,
              ":j": counts.stock.JACKET,
              ":now": nowIso,
              ":one": 1,
              ":v": expectedVersion,
            },
          }),
        );
        return true;
      } catch (err) {
        if (isConditionFailure(err)) return false;
        throw err;
      }
    },
  };
}

export function dynamoNeedRepo(doc: Doc, table: string): NeedRepo {
  return {
    async get(shelterId, periodKey) {
      const res = await doc.send(new GetCommand({ TableName: table, Key: keys.need(shelterId, periodKey) }));
      return (res.Item?.record as NeedRecord | undefined) ?? null;
    },
    async create(record, guard) {
      const written = await conditionalWrite(
        doc,
        {
          Put: {
            TableName: table,
            Item: {
              ...keys.need(record.shelterId, record.periodKey),
              record,
              revision: record.revision,
              // Old nights clean themselves up after 30 days.
              ttl: nowEpoch() + 30 * 86_400,
            },
            ConditionExpression: "attribute_not_exists(pk)",
          },
        },
        guard,
      );
      return written ? "ok" : "exists";
    },
    async replace(record, expectedRevision, guard) {
      const written = await conditionalWrite(
        doc,
        {
          Put: {
            TableName: table,
            Item: {
              ...keys.need(record.shelterId, record.periodKey),
              record,
              revision: record.revision,
              ttl: nowEpoch() + 30 * 86_400,
            },
            ConditionExpression: "revision = :r",
            ExpressionAttributeValues: { ":r": expectedRevision },
          },
        },
        guard,
      );
      return written ? "ok" : "conflict";
    },
  };
}

export function dynamoForecastStore(doc: Doc, table: string): ForecastStore {
  return {
    async get(cacheKey) {
      const res = await doc.send(new GetCommand({ TableName: table, Key: keys.forecast(cacheKey) }));
      return (res.Item?.snapshot as ForecastSnapshot | undefined) ?? null;
    },
    async put(cacheKey, snapshot) {
      await doc.send(
        new PutCommand({
          TableName: table,
          Item: { ...keys.forecast(cacheKey), snapshot, ttl: nowEpoch() + 2 * 86_400 },
        }),
      );
    },
  };
}

/** Run records for scheduled jobs: RUN#<job> / <bucket>, kept 7 days. */
export function dynamoRunLog(doc: Doc, table: string): RunLog {
  const ttl = () => nowEpoch() + 7 * 86_400;
  return {
    async get(job, bucket) {
      const res = await doc.send(
        new GetCommand({ TableName: table, Key: keys.run(job, bucket), ConsistentRead: true }),
      );
      return (res.Item as RunRecord | undefined) ?? null;
    },
    async begin(job, bucket, nowIso, guard) {
      await conditionalWrite(
        doc,
        {
          Update: {
            TableName: table,
            Key: keys.run(job, bucket),
            UpdateExpression:
              "SET #s = :running, job = :job, #b = :bucket, startedAt = :now, #ttl = :ttl REMOVE finishedAt, failures ADD attempts :one",
            ExpressionAttributeNames: { "#s": "status", "#b": "bucket", "#ttl": "ttl" },
            ExpressionAttributeValues: {
              ":running": "RUNNING",
              ":job": job,
              ":bucket": bucket,
              ":now": nowIso,
              ":ttl": ttl(),
              ":one": 1,
            },
          },
        },
        guard,
      );
    },
    async finish(job, bucket, outcome, nowIso, guard) {
      await conditionalWrite(
        doc,
        {
          Update: {
            TableName: table,
            Key: keys.run(job, bucket),
            UpdateExpression:
              "SET #s = :status, job = :job, #b = :bucket, finishedAt = :now, #sum = :summary, failures = :failures, #ttl = :ttl",
            ExpressionAttributeNames: { "#s": "status", "#b": "bucket", "#ttl": "ttl", "#sum": "summary" },
            ExpressionAttributeValues: {
              ":status": outcome.status,
              ":job": job,
              ":bucket": bucket,
              ":now": nowIso,
              ":summary": outcome.summary ?? {},
              ":failures": (outcome.failures ?? []).slice(0, 20),
              ":ttl": ttl(),
            },
          },
        },
        guard,
      );
    },
  };
}
