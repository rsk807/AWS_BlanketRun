import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

import {
  SHELTER_INDEX_PK,
  keys,
  type NeedRepo,
  type RunLock,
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

function toProfile(item: Record<string, unknown>): ShelterProfile {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    shelterId: String(item.shelterId),
    name: String(item.name ?? item.shelterId),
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
    async saveForecastSummary(shelterId, summary) {
      await doc.send(
        new UpdateCommand({
          TableName: table,
          Key: keys.shelter(shelterId),
          UpdateExpression: "SET forecast = :f",
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeValues: { ":f": summary },
        }),
      );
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
    async create(record) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: {
              ...keys.need(record.shelterId, record.periodKey),
              record,
              revision: record.revision,
              // Old nights clean themselves up after 30 days.
              ttl: nowEpoch() + 30 * 86_400,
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
    async replace(record, expectedRevision) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: {
              ...keys.need(record.shelterId, record.periodKey),
              record,
              revision: record.revision,
              ttl: nowEpoch() + 30 * 86_400,
            },
            ConditionExpression: "revision = :r",
            ExpressionAttributeValues: { ":r": expectedRevision },
          }),
        );
        return "ok";
      } catch (err) {
        if (isConditionFailure(err)) return "conflict";
        throw err;
      }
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

export function dynamoRunLock(doc: Doc, table: string): RunLock {
  return {
    async acquire(job, bucket, ttlSeconds) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: { ...keys.run(job, bucket), startedAt: new Date().toISOString(), ttl: nowEpoch() + ttlSeconds },
            ConditionExpression: "attribute_not_exists(pk)",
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
