import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Pages and dashboard panels every signed-in user sees must not carry
 * unfinished placeholder wording. (Sample-scenario text lives in data/,
 * simulation/ and services/, which production builds never show.)
 */
const ROUTES = join(import.meta.dir, "..", "routes");
const BANNED = [/once accounts are connected/i, /coming soon/i, /lorem ipsum/i, /\bTODO\b/, /Available once/i];

describe("production copy", () => {
  test("no placeholder wording on any page", () => {
    const hits: string[] = [];
    for (const f of readdirSync(ROUTES).filter((x) => x.endsWith(".tsx"))) {
      const text = readFileSync(join(ROUTES, f), "utf8");
      for (const re of BANNED) if (re.test(text)) hits.push(`${f}: ${re}`);
    }
    expect(hits).toEqual([]);
  });
});
