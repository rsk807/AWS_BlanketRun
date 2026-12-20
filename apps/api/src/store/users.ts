import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

import type { Role } from "../http/auth";
import type { Doc } from "./dynamo";

/**
 * Users, their scopes and volunteer access requests, in the existing table:
 *
 *   USER#<sub>      PROFILE              role, status (gsi1: USERS / <role>#<email>)
 *   USER#<sub>      SCOPE#SHELTER#<id>   may act on this shelter
 *   USER#<sub>      SCOPE#CENTRE#<id>    may act on this centre
 *   REQUEST#<id>    REQUEST              volunteer access request (gsi1: REQUEST#PENDING / createdAt)
 *
 * Scope items are written only by platform admins. Nothing here is read from
 * Cognito custom attributes, which users could edit and which hold one value.
 */
export type UserStatus = "INVITED" | "ACTIVE" | "PENDING" | "SUSPENDED";

export interface UserRecord {
  sub: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  shelterIds: string[];
  centreIds: string[];
  createdAt: string;
  invitedBy: string | null;
}

export interface AccessRequest {
  id: string;
  name: string;
  email: string;
  note: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
}

export interface UserRepo {
  get(sub: string): Promise<UserRecord | null>;
  list(): Promise<UserRecord[]>;
  /** Creates the profile and its scopes in one transaction; fails if the user exists. */
  create(user: UserRecord): Promise<"ok" | "exists">;
  setStatus(sub: string, status: UserStatus): Promise<boolean>;
  setScopes(sub: string, shelterIds: string[], centreIds: string[]): Promise<void>;
}

export interface RequestRepo {
  create(req: AccessRequest, ttlSeconds: number): Promise<"ok" | "exists">;
  get(id: string): Promise<AccessRequest | null>;
  listPending(): Promise<AccessRequest[]>;
  /** Conditional on the request still being PENDING, so it is decided once. */
  decide(id: string, status: "APPROVED" | "REJECTED", by: string, at: string): Promise<boolean>;
}

const userPk = (sub: string) => `USER#${sub}`;

function scopeItems(sub: string, shelterIds: string[], centreIds: string[]) {
  return [
    ...shelterIds.map((id) => ({ pk: userPk(sub), sk: `SCOPE#SHELTER#${id}`, shelterId: id })),
    ...centreIds.map((id) => ({ pk: userPk(sub), sk: `SCOPE#CENTRE#${id}`, centreId: id })),
  ];
}

function isCondition(err: unknown) {
  const n = (err as Error)?.name;
  return n === "ConditionalCheckFailedException" || n === "TransactionCanceledException";
}

export function dynamoUserRepo(doc: Doc, table: string): UserRepo {
  async function load(sub: string) {
    const res = await doc.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": userPk(sub) },
        // Every /v1 request checks status and scope here: a suspension or a
        // scope change must apply to the very next request.
        ConsistentRead: true,
      }),
    );
    return res.Items ?? [];
  }
  return {
    async get(sub) {
      const rows = await load(sub);
      const profile = rows.find((r) => r.sk === "PROFILE");
      if (!profile) return null;
      return {
        sub,
        email: String(profile.email ?? ""),
        name: String(profile.name ?? ""),
        role: profile.role as Role,
        status: profile.status as UserStatus,
        createdAt: String(profile.createdAt ?? ""),
        invitedBy: typeof profile.invitedBy === "string" ? profile.invitedBy : null,
        shelterIds: rows.filter((r) => String(r.sk).startsWith("SCOPE#SHELTER#")).map((r) => String(r.shelterId)),
        centreIds: rows.filter((r) => String(r.sk).startsWith("SCOPE#CENTRE#")).map((r) => String(r.centreId)),
      };
    },
    async list() {
      const subs: string[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const page = await doc.send(
          new QueryCommand({
            TableName: table,
            IndexName: "gsi1",
            KeyConditionExpression: "gsi1pk = :pk",
            ExpressionAttributeValues: { ":pk": "USERS" },
            ExclusiveStartKey: startKey,
          }),
        );
        subs.push(...(page.Items ?? []).map((i) => String(i.sub)));
        startKey = page.LastEvaluatedKey;
      } while (startKey);
      const users = await Promise.all(subs.map((s) => this.get(s)));
      return users.filter((u): u is UserRecord => !!u);
    },
    async create(user) {
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: table,
                  Item: {
                    pk: userPk(user.sub),
                    sk: "PROFILE",
                    sub: user.sub,
                    email: user.email,
                    name: user.name,
                    role: user.role,
                    status: user.status,
                    createdAt: user.createdAt,
                    invitedBy: user.invitedBy,
                    gsi1pk: "USERS",
                    gsi1sk: `${user.role}#${user.email}`,
                  },
                  ConditionExpression: "attribute_not_exists(pk)",
                },
              },
              ...scopeItems(user.sub, user.shelterIds, user.centreIds).map((Item) => ({
                Put: { TableName: table, Item },
              })),
            ],
          }),
        );
        return "ok";
      } catch (err) {
        if (isCondition(err)) return "exists";
        throw err;
      }
    },
    async setStatus(sub, status) {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: { pk: userPk(sub), sk: "PROFILE" },
            UpdateExpression: "SET #s = :s",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":s": status },
          }),
        );
        return true;
      } catch (err) {
        if (isCondition(err)) return false;
        throw err;
      }
    },
    async setScopes(sub, shelterIds, centreIds) {
      const rows = await load(sub);
      for (const r of rows.filter((x) => String(x.sk).startsWith("SCOPE#"))) {
        await doc.send(new DeleteCommand({ TableName: table, Key: { pk: r.pk, sk: r.sk } }));
      }
      for (const Item of scopeItems(sub, shelterIds, centreIds)) {
        await doc.send(new PutCommand({ TableName: table, Item }));
      }
    },
  };
}

export function dynamoRequestRepo(doc: Doc, table: string): RequestRepo {
  const key = (id: string) => ({ pk: `REQUEST#${id}`, sk: "REQUEST" });
  return {
    async create(req, ttlSeconds) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: {
              ...key(req.id),
              ...req,
              gsi1pk: "REQUEST#PENDING",
              gsi1sk: req.createdAt,
              ttl: Math.floor(Date.parse(req.createdAt) / 1000) + ttlSeconds,
            },
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
        return "ok";
      } catch (err) {
        if (isCondition(err)) return "exists";
        throw err;
      }
    },
    async get(id) {
      const res = await doc.send(new GetCommand({ TableName: table, Key: key(id) }));
      return (res.Item as AccessRequest | undefined) ?? null;
    },
    async listPending() {
      const res = await doc.send(
        new QueryCommand({
          TableName: table,
          IndexName: "gsi1",
          KeyConditionExpression: "gsi1pk = :pk",
          ExpressionAttributeValues: { ":pk": "REQUEST#PENDING" },
        }),
      );
      return (res.Items ?? []) as AccessRequest[];
    },
    async decide(id, status, by, at) {
      try {
        // Leaves the pending index (REMOVE gsi1pk) in the same conditional write.
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: key(id),
            UpdateExpression: "SET #s = :to, decidedBy = :by, decidedAt = :at REMOVE gsi1pk, gsi1sk",
            ConditionExpression: "#s = :pending",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":to": status, ":by": by, ":at": at, ":pending": "PENDING" },
          }),
        );
        return true;
      } catch (err) {
        if (isCondition(err)) return false;
        throw err;
      }
    },
  };
}
