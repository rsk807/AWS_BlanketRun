import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

import type { Doc } from "../store/dynamo";

/**
 * Server-side sessions. The browser holds only an opaque random id in an
 * HttpOnly cookie. The table stores the SHA-256 of that id as the key, and the
 * Cognito tokens only as AES-256-GCM ciphertext under a key derived (HKDF)
 * from the id itself. The id is never stored, so a leaked table, backup or
 * export holds no usable token, and a leaked row can't be replayed as a cookie.
 * The server needs the real refresh token to call Cognito, so a one-way hash
 * alone would not work; this gives the same "useless if read" property.
 *
 *   SESSION#<sha256(id)>    SESSION   sub, username, sealed refresh token, expiry (ttl)
 *   MFASETUP#<sha256(id)>   PENDING   an admin's TOTP enrolment in progress (10 min), sealed tokens
 *
 * Rows written before sealing (plaintext `refreshToken`) are still read, and
 * are sealed (plaintext removed) the first time their cookie is used.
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

const SEAL_VERSION = "v1";

function sealKey(id: string, purpose: string) {
  // Domain-separated from the SHA-256 lookup key, so the stored key reveals nothing.
  return Buffer.from(hkdfSync("sha256", id, "blanketrun-session-seal", purpose, 32));
}

/** Encrypts a token for one row: the row key is bound as associated data, so ciphertext can't be moved. */
export function seal(id: string, purpose: string, rowKey: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey(id, purpose), iv);
  cipher.setAAD(Buffer.from(rowKey));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    SEAL_VERSION,
    iv.toString("base64url"),
    ct.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
}

/** Decrypts, or null if the value was tampered with, moved, or sealed under another id. */
export function unseal(id: string, purpose: string, rowKey: string, sealed: string): string | null {
  const [v, iv, ct, tag] = sealed.split(".");
  if (v !== SEAL_VERSION || !iv || !ct || !tag) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", sealKey(id, purpose), Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(rowKey));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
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
      const key = sessionKey(id);
      const { refreshToken, ...rest } = s;
      await doc.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...key,
            ...rest,
            refreshTokenSealed: seal(id, "refresh", key.pk, refreshToken),
            createdAt: nowMs,
            expiresAt,
            ttl: Math.floor(expiresAt / 1000),
          },
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
      return { id, expiresAt };
    },
    async get(id, nowMs) {
      if (!isSessionId(id)) return null;
      const key = sessionKey(id);
      const res = await doc.send(new GetCommand({ TableName: table, Key: key }));
      const item = res.Item;
      // TTL deletion is lazy, so expiry is checked here as well.
      if (!item || !(Number(item.expiresAt) > nowMs)) return null;
      let refreshToken: string | null = null;
      if (typeof item.refreshTokenSealed === "string") {
        refreshToken = unseal(id, "refresh", key.pk, item.refreshTokenSealed);
      } else if (typeof item.refreshToken === "string") {
        // A row from before sealing: use it once and seal it now.
        refreshToken = item.refreshToken;
        await this.rotate(id, refreshToken);
      }
      if (!refreshToken) return null;
      return {
        sub: String(item.sub),
        username: String(item.username),
        refreshToken,
        originJti: typeof item.originJti === "string" ? item.originJti : undefined,
        createdAt: Number(item.createdAt),
        expiresAt: Number(item.expiresAt),
      };
    },
    async rotate(id, refreshToken) {
      const key = sessionKey(id);
      await doc.send(
        new UpdateCommand({
          TableName: table,
          Key: key,
          UpdateExpression: "SET refreshTokenSealed = :t REMOVE refreshToken",
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeValues: { ":t": seal(id, "refresh", key.pk, refreshToken) },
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
      const key = mfaKey(id);
      await doc.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...key,
            sub: p.sub,
            username: p.username,
            accessTokenSealed: seal(id, "mfa-access", key.pk, p.accessToken),
            refreshTokenSealed: seal(id, "mfa-refresh", key.pk, p.refreshToken),
            expiresAt,
            ttl: Math.floor(expiresAt / 1000),
          },
        }),
      );
      return id;
    },
    async takePendingMfa(id, nowMs) {
      if (!isSessionId(id)) return null;
      const key = mfaKey(id);
      const res = await doc.send(new GetCommand({ TableName: table, Key: key }));
      const item = res.Item;
      if (!item || !(Number(item.expiresAt) > nowMs)) return null;
      // Enrolments last 10 minutes, so rows from before sealing are simply refused (the admin signs in again).
      const accessToken =
        typeof item.accessTokenSealed === "string" ? unseal(id, "mfa-access", key.pk, item.accessTokenSealed) : null;
      const refreshToken =
        typeof item.refreshTokenSealed === "string" ? unseal(id, "mfa-refresh", key.pk, item.refreshTokenSealed) : null;
      if (!accessToken || !refreshToken) return null;
      return {
        sub: String(item.sub),
        username: String(item.username),
        accessToken,
        refreshToken,
        expiresAt: Number(item.expiresAt),
      };
    },
    async dropPendingMfa(id) {
      if (!isSessionId(id)) return;
      await doc.send(new DeleteCommand({ TableName: table, Key: mfaKey(id) }));
    },
  };
}
