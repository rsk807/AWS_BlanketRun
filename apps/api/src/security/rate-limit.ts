import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { createHash } from "node:crypto";

import type { Doc } from "../store/dynamo";

/**
 * A fixed-window counter in DynamoDB, for public endpoints that write data or
 * send email. One atomic update per call; the item expires on its own. The
 * subject (an IP address) is stored only as a hash.
 *
 *   RATE#<bucket>#<sha256(subject)>   <window start>   count (ttl)
 */
export async function withinRate(
  doc: Doc,
  table: string,
  bucket: string,
  subject: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): Promise<boolean> {
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  const res = await doc.send(
    new UpdateCommand({
      TableName: table,
      Key: {
        pk: `RATE#${bucket}#${createHash("sha256").update(subject).digest("hex")}`,
        sk: String(windowStart),
      },
      UpdateExpression: "SET #ttl = :ttl ADD hits :one",
      ExpressionAttributeNames: { "#ttl": "ttl" },
      ExpressionAttributeValues: { ":one": 1, ":ttl": Math.floor((windowStart + 2 * windowMs) / 1000) },
      ReturnValues: "ALL_NEW",
    }),
  );
  return Number(res.Attributes?.hits ?? 1) <= limit;
}
