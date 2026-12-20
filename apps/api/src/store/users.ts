import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { createHash } from "node:crypto";

import { auditItem } from "./records";

import type { Role } from "../http/auth";
import type { Doc } from "./dynamo";

/** The audit entry written in the same transaction as an authorization change. */
export type AuditInput = Parameters<typeof auditItem>[1];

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
  /** The profile's scopeVersion: changes with every admin edit (status or places). */
  version?: number;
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
  /** One page of users (index order: role, then email). */
  listPage(
    limit: number,
    startKey?: Record<string, string>,
  ): Promise<{ users: UserRecord[]; next?: Record<string, unknown> }>;
  /** Creates the profile, its scopes and (if given) its audit entry in one transaction; fails if the user exists. */
  create(user: UserRecord, audit?: AuditInput): Promise<"ok" | "exists">;
  /** A system status change (an invited user's first sign-in). Admin changes use `update`. */
  setStatus(sub: string, status: UserStatus): Promise<boolean>;
  /**
   * An admin's change to status and/or scopes, with its audit entry, in one
   * transaction: either all of it is stored or none of it. Guarded by the
   * profile's `scopeVersion`, so two concurrent scope edits can't interleave.
   */
  update(
    sub: string,
    change: { status?: UserStatus; shelterIds?: string[]; centreIds?: string[] },
    audit: AuditInput,
    /** When given, the edit applies only if the profile is still at this version. */
    expectedVersion?: number,
  ): Promise<"ok" | "missing" | "conflict">;
}

export interface RequestRepo {
  create(req: AccessRequest, ttlSeconds: number): Promise<"ok" | "exists">;
  get(id: string): Promise<AccessRequest | null>;
  listPending(
    limit?: number,
    startKey?: Record<string, string>,
  ): Promise<{ requests: AccessRequest[]; next?: Record<string, unknown> }>;
  /** Conditional on the request still being PENDING, so it is decided once; the audit entry is in the same transaction. */
  decide(id: string, status: "APPROVED" | "REJECTED", by: string, at: string, audit: AuditInput): Promise<boolean>;
  /**
   * Puts an approved request back in the queue when its invitation failed.
   * Only the admin who approved it, and only while it is still APPROVED.
   */
  reopen(id: string, by: string, audit: AuditInput): Promise<boolean>;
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
        version: Number(profile.scopeVersion ?? 0),
        shelterIds: rows.filter((r) => String(r.sk).startsWith("SCOPE#SHELTER#")).map((r) => String(r.shelterId)),
        centreIds: rows.filter((r) => String(r.sk).startsWith("SCOPE#CENTRE#")).map((r) => String(r.centreId)),
      };
    },
    async listPage(limit, startKey) {
      const page = await doc.send(
        new QueryCommand({
          TableName: table,
          IndexName: "gsi1",
          KeyConditionExpression: "gsi1pk = :pk",
          ExpressionAttributeValues: { ":pk": "USERS" },
          Limit: limit,
          ExclusiveStartKey: startKey,
        }),
      );
      const users = await Promise.all((page.Items ?? []).map((i) => this.get(String(i.sub))));
      return { users: users.filter((u): u is UserRecord => !!u), next: page.LastEvaluatedKey };
    },
    async create(user, audit) {
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              ...(audit ? [auditItem(table, audit)] : []),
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
    async update(sub, change, audit, expectedVersion) {
      const rows = await load(sub);
      const profile = rows.find((r) => r.sk === "PROFILE");
      if (!profile) return "missing";
      const seen = Number(profile.scopeVersion ?? 0);
      // The admin's screen was out of date: refuse rather than overwrite.
      if (expectedVersion !== undefined && expectedVersion !== seen) return "conflict";
      const items: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]> = [];
      if (change.shelterIds !== undefined || change.centreIds !== undefined) {
        const current = new Set(rows.filter((r) => String(r.sk).startsWith("SCOPE#")).map((r) => String(r.sk)));
        const wanted = scopeItems(sub, change.shelterIds ?? [], change.centreIds ?? []);
        const wantedSks = new Set(wanted.map((w) => w.sk));
        // Only the difference: one transaction can't touch the same item twice.
        for (const sk of current)
          if (!wantedSks.has(sk)) items.push({ Delete: { TableName: table, Key: { pk: userPk(sub), sk } } });
        for (const Item of wanted) if (!current.has(Item.sk)) items.push({ Put: { TableName: table, Item } });
      }
      const names: Record<string, string> = {};
      const values: Record<string, unknown> = { ":next": seen + 1 };
      let set = "scopeVersion = :next";
      if (change.status !== undefined) {
        set += ", #s = :s";
        names["#s"] = "status";
        values[":s"] = change.status;
      }
      if (seen === 0) {
        values[":zero"] = 0;
      } else {
        values[":seen"] = seen;
      }
      items.push({
        Update: {
          TableName: table,
          Key: { pk: userPk(sub), sk: "PROFILE" },
          UpdateExpression: `SET ${set}`,
          ConditionExpression:
            seen === 0
              ? "attribute_exists(pk) AND (attribute_not_exists(scopeVersion) OR scopeVersion = :zero)"
              : "attribute_exists(pk) AND scopeVersion = :seen",
          ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
          ExpressionAttributeValues: values,
        },
      });
      items.push(auditItem(table, audit));
      try {
        await doc.send(new TransactWriteCommand({ TransactItems: items }));
        return "ok";
      } catch (err) {
        if (isCondition(err)) return "conflict";
        throw err;
      }
    },
  };
}

export function dynamoRequestRepo(doc: Doc, table: string): RequestRepo {
  const key = (id: string) => ({ pk: `REQUEST#${id}`, sk: "REQUEST" });
  /** One pending request per email. The email appears only as a hash in this key. */
  const emailGuard = (emailHash: string) => ({ pk: `REQEMAIL#${emailHash}`, sk: "PENDING" });
  return {
    async create(req, ttlSeconds) {
      const emailHash = createHash("sha256").update(req.email.trim().toLowerCase()).digest("hex");
      const ttl = Math.floor(Date.parse(req.createdAt) / 1000) + ttlSeconds;
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: table,
                  Item: { ...emailGuard(emailHash), requestId: req.id, ttl },
                  ConditionExpression: "attribute_not_exists(pk)",
                },
              },
              {
                Put: {
                  TableName: table,
                  Item: {
                    ...key(req.id),
                    ...req,
                    emailHash,
                    gsi1pk: "REQUEST#PENDING",
                    gsi1sk: req.createdAt,
                    ttl,
                  },
                  ConditionExpression: "attribute_not_exists(pk)",
                },
              },
            ],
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
    async listPending(limit = 50, startKey) {
      const res = await doc.send(
        new QueryCommand({
          TableName: table,
          IndexName: "gsi1",
          KeyConditionExpression: "gsi1pk = :pk",
          ExpressionAttributeValues: { ":pk": "REQUEST#PENDING" },
          Limit: limit,
          ExclusiveStartKey: startKey,
        }),
      );
      // Only the fields the admin screen shows; internal keys and the email hash stay here.
      const requests = (res.Items ?? []).map((i) => ({
        id: String(i.id),
        name: String(i.name),
        email: String(i.email),
        note: String(i.note ?? ""),
        status: i.status as AccessRequest["status"],
        createdAt: String(i.createdAt),
      }));
      return { requests, next: res.LastEvaluatedKey };
    },
    async decide(id, status, by, at, audit) {
      const current = (await doc.send(new GetCommand({ TableName: table, Key: key(id), ConsistentRead: true }))).Item;
      const emailHash = typeof current?.emailHash === "string" ? current.emailHash : null;
      try {
        // Leaves the pending index (REMOVE gsi1pk) in the same conditional write,
        // with its audit entry in the same transaction.
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: table,
                  Key: key(id),
                  UpdateExpression: "SET #s = :to, decidedBy = :by, decidedAt = :at REMOVE gsi1pk, gsi1sk",
                  ConditionExpression: "#s = :pending",
                  ExpressionAttributeNames: { "#s": "status" },
                  ExpressionAttributeValues: { ":to": status, ":by": by, ":at": at, ":pending": "PENDING" },
                },
              },
              auditItem(table, audit),
              // A decided request frees its email for a new request later.
              ...(emailHash ? [{ Delete: { TableName: table, Key: emailGuard(emailHash) } }] : []),
            ],
          }),
        );
        return true;
      } catch (err) {
        if (isCondition(err)) return false;
        throw err;
      }
    },
    async reopen(id, by, audit) {
      const current = (await doc.send(new GetCommand({ TableName: table, Key: key(id), ConsistentRead: true }))).Item;
      if (!current) return false;
      const emailHash = typeof current.emailHash === "string" ? current.emailHash : null;
      const reopenItem = {
        Update: {
          TableName: table,
          Key: key(id),
          UpdateExpression: "SET #s = :pending, gsi1pk = :gpk, gsi1sk = :gsk REMOVE decidedBy, decidedAt",
          ConditionExpression: "#s = :approved AND decidedBy = :by",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":pending": "PENDING",
            ":approved": "APPROVED",
            ":by": by,
            ":gpk": "REQUEST#PENDING",
            ":gsk": String(current.createdAt),
          },
        },
      };
      const attempt = async (withGuard: boolean) =>
        doc.send(
          new TransactWriteCommand({
            TransactItems: [
              reopenItem,
              auditItem(table, audit),
              ...(withGuard && emailHash
                ? [
                    {
                      Put: {
                        TableName: table,
                        Item: { ...emailGuard(emailHash), requestId: id, ttl: current.ttl },
                        ConditionExpression: "attribute_not_exists(pk)",
                      },
                    },
                  ]
                : []),
            ],
          }),
        );
      try {
        await attempt(true);
        return true;
      } catch (err) {
        if (!isCondition(err)) throw err;
      }
      // A newer request for the same email holds the guard: reopen without it.
      try {
        await attempt(false);
        return true;
      } catch (err) {
        if (isCondition(err)) return false;
        throw err;
      }
    },
  };
}
