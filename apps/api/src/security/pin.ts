import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

import type { Doc } from "../store/dynamo";

/**
 * Shelter handover PINs.
 *
 * Hashing: scrypt (memory-hard, built into Node, so nothing native to bundle
 * for Lambda) with a random 16-byte salt per PIN and the OWASP parameters
 * N=2^17, r=8, p=1. Stored as
 *   scrypt$<N>$<r>$<p>$<salt b64url>$<hash b64url>
 * Argon2id would be the first choice, but Node 22 (the Lambda runtime) has no
 * built-in Argon2 and a native module would have to be cross-built for arm64.
 *
 * A 4–8 digit PIN has little entropy, so the hash alone cannot stop someone
 * who has a copy of the table; the online limits below are the main
 * protection, and the PIN only ever confirms a handover of reserved stock.
 *
 * Legacy hashes (unsalted SHA-256 of "<shelterId>:<pin>", 64 hex characters)
 * still verify, and are replaced with a scrypt hash on the next successful
 * handover (`needsRehash`). PINs and hashes are never logged or returned.
 */

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

export const DEFAULT_PIN_PARAMS: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 32;

function scrypt(pin: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const options: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 256 * 1024 * 1024 };
  return new Promise((resolve, reject) =>
    scryptCb(pin, salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPin(pin: string, params: ScryptParams = DEFAULT_PIN_PARAMS): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pin.trim(), salt, params);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

const LEGACY = /^[0-9a-f]{64}$/;

/** Legacy format, kept only to verify PINs set before scrypt. */
export function legacyPinHash(shelterId: string, pin: string) {
  return createHash("sha256").update(`${shelterId}:${pin.trim()}`).digest("hex");
}

export async function verifyPin(
  stored: string,
  shelterId: string,
  pin: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (LEGACY.test(stored)) {
    const a = Buffer.from(stored, "hex");
    const b = Buffer.from(legacyPinHash(shelterId, pin), "hex");
    const ok = a.length === b.length && timingSafeEqual(a, b);
    return { ok, needsRehash: ok };
  }
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return { ok: false, needsRehash: false };
  const [, n, r, p, saltB64, hashB64] = parts;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (![params.N, params.r, params.p].every((v) => Number.isInteger(v) && v > 0) || params.N > 2 ** 20) {
    return { ok: false, needsRehash: false };
  }
  const expected = Buffer.from(hashB64!, "base64url");
  const actual = await scrypt(pin.trim(), Buffer.from(saltB64!, "base64url"), params);
  const ok = expected.length === actual.length && timingSafeEqual(expected, actual);
  const weaker = params.N < DEFAULT_PIN_PARAMS.N || params.r < DEFAULT_PIN_PARAMS.r || params.p < DEFAULT_PIN_PARAMS.p;
  return { ok, needsRehash: ok && weaker };
}

/**
 * Online guessing limits, per shelter:
 *   - one caller: 5 wrong PINs in 15 minutes locks that caller out for 15 minutes;
 *   - everyone together: 20 wrong PINs in 15 minutes locks the shelter's
 *     handovers for 15 minutes (stops many accounts guessing in parallel).
 * Counters are atomic (ADD) and reset on a correct PIN for that caller.
 *
 *   PINGUARD#<shelterId>   CALLER#<sub>   failures, windowStart, lockedUntil (ttl)
 *   PINGUARD#<shelterId>   ALL            failures, windowStart, lockedUntil (ttl)
 */
export const PIN_LIMITS = { perCaller: 5, perShelter: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };

const guardKey = (shelterId: string, scope: string) => ({ pk: `PINGUARD#${shelterId}`, sk: scope });

export async function pinLockedUntil(doc: Doc, table: string, shelterId: string, caller: string, nowMs: number) {
  const reads = await Promise.all(
    [`CALLER#${caller}`, "ALL"].map((sk) =>
      doc.send(new GetCommand({ TableName: table, Key: guardKey(shelterId, sk), ConsistentRead: true })),
    ),
  );
  const until = Math.max(...reads.map((r) => Number(r.Item?.lockedUntil ?? 0)));
  return until > nowMs ? until : null;
}

async function countFailure(doc: Doc, table: string, shelterId: string, sk: string, limit: number, nowMs: number) {
  const key = guardKey(shelterId, sk);
  const ttl = Math.floor((nowMs + PIN_LIMITS.windowMs + PIN_LIMITS.lockMs) / 1000) + 3600;
  let failures: number;
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: key,
        UpdateExpression: "SET #ttl = :ttl ADD failures :one",
        ConditionExpression: "windowStart > :floor",
        ExpressionAttributeNames: { "#ttl": "ttl" },
        ExpressionAttributeValues: { ":one": 1, ":floor": nowMs - PIN_LIMITS.windowMs, ":ttl": ttl },
        ReturnValues: "ALL_NEW",
      }),
    );
    failures = Number(res.Attributes?.failures ?? 1);
  } catch (err) {
    if ((err as Error)?.name !== "ConditionalCheckFailedException") throw err;
    // No window yet, or it is over: start a new one (keeping any lock still in force).
    const existing = await doc.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: { ...key, failures: 1, windowStart: nowMs, lockedUntil: Number(existing.Item?.lockedUntil ?? 0), ttl },
      }),
    );
    failures = 1;
  }
  if (failures >= limit) {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: key,
        UpdateExpression: "SET lockedUntil = :until",
        ExpressionAttributeValues: { ":until": nowMs + PIN_LIMITS.lockMs },
      }),
    );
    return true;
  }
  return false;
}

/** Counts one wrong PIN. Returns true if this attempt triggered a lockout. */
export async function recordPinFailure(doc: Doc, table: string, shelterId: string, caller: string, nowMs: number) {
  const [mine, all] = await Promise.all([
    countFailure(doc, table, shelterId, `CALLER#${caller}`, PIN_LIMITS.perCaller, nowMs),
    countFailure(doc, table, shelterId, "ALL", PIN_LIMITS.perShelter, nowMs),
  ]);
  return mine || all;
}

/** A correct PIN clears that caller's counter (not the shelter-wide one). */
export async function clearPinFailures(doc: Doc, table: string, shelterId: string, caller: string) {
  await doc
    .send(
      new UpdateCommand({
        TableName: table,
        Key: guardKey(shelterId, `CALLER#${caller}`),
        UpdateExpression: "SET failures = :zero",
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeValues: { ":zero": 0 },
      }),
    )
    .catch((err: unknown) => {
      if ((err as Error)?.name !== "ConditionalCheckFailedException") throw err;
    });
}
