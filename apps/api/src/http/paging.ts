/**
 * Opaque page cursors: base64url JSON of DynamoDB's LastEvaluatedKey. A cursor
 * comes back from the client, so it is checked before use: only string key
 * attributes, the expected index partition, and nothing else.
 */
export function encodeCursor(key: Record<string, unknown> | undefined): string | null {
  return key ? Buffer.from(JSON.stringify(key)).toString("base64url") : null;
}

const KEY_ATTRS = new Set(["pk", "sk", "gsi1pk", "gsi1sk"]);

export function decodeCursor(
  raw: string | undefined,
  expect: { gsi1pk?: string; pk?: string },
): Record<string, string> | undefined | "invalid" {
  if (raw === undefined || raw === "") return undefined;
  if (raw.length > 1024) return "invalid";
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "invalid";
    const entries = Object.entries(parsed);
    if (!entries.every(([k, v]) => KEY_ATTRS.has(k) && typeof v === "string" && v.length <= 300)) return "invalid";
    const key = Object.fromEntries(entries) as Record<string, string>;
    if (expect.gsi1pk !== undefined && key.gsi1pk !== expect.gsi1pk) return "invalid";
    if (expect.pk !== undefined && key.pk !== expect.pk) return "invalid";
    return key;
  } catch {
    return "invalid";
  }
}

export function pageLimit(raw: string | undefined, fallback = 50, max = 100): number | "invalid" {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : "invalid";
}
