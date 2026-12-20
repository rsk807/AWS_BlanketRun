import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

import type { Doc } from "../store/dynamo";

/**
 * Signed-out sign-ins. Cognito gives every access token from one sign-in
 * (including those from later refreshes) the same `origin_jti`. API Gateway's
 * JWT authorizer doesn't check Cognito revocation, so logout records the
 * origin here and the data API refuses its tokens until they would have
 * expired anyway.
 *
 *   REVOKED#<origin_jti>   JTI   (ttl)
 */
const key = (originJti: string) => ({ pk: `REVOKED#${originJti}`, sk: "JTI" });

/** Access tokens live 60 minutes (infra/cognito.tf); keep the marker longer. */
const KEEP_SECONDS = 2 * 3600;

/** The `origin_jti` claim of a Cognito access token, or undefined. Only for tokens Cognito just gave us. */
export function originJtiOf(accessToken: string): string | undefined {
  const payload = accessToken.split(".")[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { origin_jti?: unknown };
    return typeof claims.origin_jti === "string" && claims.origin_jti.length <= 128 ? claims.origin_jti : undefined;
  } catch {
    return undefined;
  }
}

export async function revokeOrigin(doc: Doc, table: string, originJti: string, nowMs: number) {
  await doc.send(
    new PutCommand({
      TableName: table,
      Item: { ...key(originJti), revokedAt: nowMs, ttl: Math.floor(nowMs / 1000) + KEEP_SECONDS },
    }),
  );
}

export async function isRevoked(doc: Doc, table: string, originJti: string): Promise<boolean> {
  const res = await doc.send(new GetCommand({ TableName: table, Key: key(originJti), ConsistentRead: true }));
  return Boolean(res.Item);
}
