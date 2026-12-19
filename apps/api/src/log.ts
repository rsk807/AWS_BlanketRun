/**
 * Structured JSON logs for CloudWatch. Log ids and counts, never names,
 * phone numbers, emails or locations of people.
 */
type Fields = Record<string, string | number | boolean | null | undefined | string[]>;

function write(level: "info" | "warn" | "error", event: string, fields: Fields = {}) {
  const line = JSON.stringify({ level, event, ts: new Date().toISOString(), ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields?: Fields) => write("info", event, fields),
  warn: (event: string, fields?: Fields) => write("warn", event, fields),
  error: (event: string, fields?: Fields) => write("error", event, fields),
};

export function errorName(err: unknown) {
  return err instanceof Error ? err.name : typeof err;
}

export function errorMessage(err: unknown) {
  return err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
}
