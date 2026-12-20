/** Mailbox mapping for the live e2e script (kept apart so it can be unit-tested). */

/** Everyone the run creates or names, by tag. "reject" files a request that is refused: no account, no email. */
export const E2E_TAGS = ["admin", "centre", "shelter", "viewer", "vol1", "vol2", "reject"] as const;

/**
 * Per-role mailboxes: E2E_MAILBOXES="admin=a@x.org,centre=b@y.org,..." Tags
 * not listed use E2E_MAILBOX. Every address must be a plain mailbox (the
 * script adds the +e2e-<run>-<tag> part, which cleanup relies on).
 */
export function parseMailboxes(raw: string | undefined, fallback: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of (raw ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    const [tag, box] = part.split("=").map((x) => x.trim());
    if (!tag || !box || !(E2E_TAGS as readonly string[]).includes(tag))
      throw new Error(`E2E_MAILBOXES: unknown entry "${tag ?? ""}"`);
    if (!/^[^@+\s]+@[^@\s]+\.[^@\s]+$/.test(box)) throw new Error(`E2E_MAILBOXES: "${tag}" is not a plain mailbox`);
    map[tag] = box.toLowerCase();
  }
  for (const tag of E2E_TAGS) {
    if (!map[tag]) {
      if (!/^[^@+\s]+@[^@\s]+\.[^@\s]+$/.test(fallback))
        throw new Error(`No mailbox for "${tag}": set E2E_MAILBOX or list it in E2E_MAILBOXES`);
      map[tag] = fallback.toLowerCase();
    }
  }
  return map;
}

/** The e2e address for one tag: the mailbox's local part plus +e2e-<run>-<tag>. */
export const e2eAddress = (mailbox: string, runTag: string, tag: string) =>
  mailbox.replace("@", `+e2e-${runTag}-${tag}@`);

const SECRET_KEYS = /token|password|secret|session|totp|code|cookie|authorization/i;

/** JSON for logs, with credentials removed: secret-named fields, JWTs and session cookies. */
export function redact(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) => (key && SECRET_KEYS.test(key) ? "<redacted>" : v))
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "<jwt>")
    .replace(/__Host-br_session=[^;"\s]+/g, "__Host-br_session=<redacted>");
}
