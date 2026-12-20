import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { createHash, randomBytes } from "node:crypto";

import type { Doc } from "../store/dynamo";

/**
 * Server-side sessions. The browser holds only an opaque random id in an
 * HttpOnly cookie; the Cognito refresh token stays here, under the SHA-256 of
 * that id, so a leaked table row cannot be replayed as a cookie and a leaked
 * cookie never exposes a Cognito token.
 *
 *   SESSION#<sha256(id)>    SESSION   sub, username, refresh token, expiry (ttl)
 *   MFASETUP#<sha256(id)>   PENDING   an admin's TOTP enrolment in progress (10 min)
 */
export interface Session {
  sub: string;
  username: string;
  refreshToken: string;
  /** Cognito's origin_jti for this sign-in, so logout can refuse its access tokens. */
  originJti?: string;
  createdAt: number;
  expiresAt: number;
}

export interface PendingMfaSetup {
  sub: string;
  username: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface SessionStore {
  create(
    s: Omit<Session, "createdAt" | "expiresAt">,
    nowMs: number,
    days: number,
  ): Promise<{ id: string; expiresAt: number }>;
  get(id: string, nowMs: number): Promise<Session | null>;
  rotate(id: string, refreshToken: string): Promise<void>;
  delete(id: string): Promise<void>;
  createPendingMfa(p: Omit<PendingMfaSetup, "expiresAt">, nowMs: number): Promise<string>;
  takePendingMfa(id: string, nowMs: number): Promise<PendingMfaSetup | null>;
  dropPendingMfa(id: string): Promise<void>;
}

export const newSessionId = () => randomBytes(32).toString("base64url");
export const hashId = (id: string) => createHash("sha256").update(id).digest("hex");
/** Cookie values we issue are 43 base64url characters; anything else is rejected before a lookup. */
export const isSessionId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);

export function dynamoSessionStore(doc: Doc, table: string): SessionStore {
  const sessionKey = (id: string) => ({ pk: `SESSION#${hashId(id)}`, sk: "SESSION" });
  const mfaKey = (id: string) => ({ pk: `MFASETUP#${hashId(id)}`, sk: "PENDING" });
  return {
    async create(s, nowMs, days) {
      const id = newSessionId();
      const expiresAt = nowMs + days * 24 * 3600 * 1000;
      await doc.send(
        new PutCommand({
          TableName: table,
          Item: { ...sessionKey(id), ...s, createdAt: nowMs, expiresAt, ttl: Math.floor(expiresAt / 1000) },
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
      return { id, expiresAt };
    },
    async get(id, nowMs) {
      if (!isSessionId(id)) return null;
      const res = await doc.send(new GetCommand({ TableName: table, Key: sessionKey(id) }));
      const item = res.Item as Session | undefined;
      // TTL deletion is lazy, so expiry is checked here as well.
      return item && item.expiresAt > nowMs ? item : null;
    },
    async rotate(id, refreshToken) {
      await doc.send(
        new UpdateCommand({
          TableName: table,
          Key: sessionKey(id),
          UpdateExpression: "SET refreshToken = :t",
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeValues: { ":t": refreshToken },
        }),
      );
    },
    async delete(id) {
      if (!isSessionId(id)) return;
      await doc.send(new DeleteCommand({ TableName: table, Key: sessionKey(id) }));
    },
    async createPendingMfa(p, nowMs) {
      const id = newSessionId();
      const expiresAt = nowMs + 10 * 60_000;
      await doc.send(
        new PutCommand({
          TableName: table,
          Item: { ...mfaKey(id), ...p, expiresAt, ttl: Math.floor(expiresAt / 1000) },
        }),
      );
      return id;
    },
    async takePendingMfa(id, nowMs) {
      if (!isSessionId(id)) return null;
      const res = await doc.send(new GetCommand({ TableName: table, Key: mfaKey(id) }));
      const item = res.Item as PendingMfaSetup | undefined;
      if (!item || item.expiresAt <= nowMs) return null;
      return item;
    },
    async dropPendingMfa(id) {
      if (!isSessionId(id)) return;
      await doc.send(new DeleteCommand({ TableName: table, Key: mfaKey(id) }));
    },
  };
}
