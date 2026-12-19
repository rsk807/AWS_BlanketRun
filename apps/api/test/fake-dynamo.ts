/**
 * In-memory stand-in for the DynamoDB document client, for tests only.
 *
 * It implements the subset of expressions this codebase uses, with DynamoDB's
 * semantics where they matter for correctness:
 *   - a TransactWrite evaluates every condition first and applies all writes or
 *     none, failing with TransactionCanceledException and per-item reasons;
 *   - a conditional Put/Update/Delete fails with ConditionalCheckFailedException;
 *   - each call yields to the event loop first, so concurrent callers really
 *     interleave between calls (never inside one), as with the real service.
 *
 * Expression grammar supported: conditions are `OR` / `AND` combinations
 * (with parentheses) of attribute_exists(p), attribute_not_exists(p),
 * begins_with(p, :v) and `operand OP operand` (=, <>, <, <=, >, >=); updates are
 * SET (a = b, a = b + c, a = b - c, if_not_exists(p, :v)), ADD and REMOVE
 * clauses. Update supports ReturnValues ALL_NEW; Query supports Limit with
 * LastEvaluatedKey / ExclusiveStartKey paging.
 *
 * Failure injection: `failNext(kind, error)` makes the next command of that
 * kind throw, to test partial failures and lost leases.
 */

import type { Doc } from "../src/store/dynamo";

type Item = Record<string, unknown>;
type Names = Record<string, string> | undefined;
type Values = Record<string, unknown> | undefined;

interface Input {
  TableName?: string;
  Key?: Item;
  Item?: Item;
  IndexName?: string;
  UpdateExpression?: string;
  ConditionExpression?: string;
  KeyConditionExpression?: string;
  FilterExpression?: string;
  ExpressionAttributeNames?: Names;
  ExpressionAttributeValues?: Values;
  Limit?: number;
  ReturnValues?: string;
  ConsistentRead?: boolean;
  ScanIndexForward?: boolean;
  ExclusiveStartKey?: Item;
  TransactItems?: { Put?: Input; Update?: Input; Delete?: Input; ConditionCheck?: Input }[];
}

export class FakeError extends Error {
  constructor(
    name: string,
    message: string,
    readonly CancellationReasons?: { Code: string }[],
  ) {
    super(message);
    this.name = name;
  }
}

const keyOf = (k: Item) => `${String(k.pk)}\u0000${String(k.sk)}`;
const clone = <T>(v: T): T => structuredClone(v);

function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && s.startsWith(sep, i)) {
      out.push(cur);
      cur = "";
      i += sep.length - 1;
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean);
}

const name = (p: string, names: Names) => (p.startsWith("#") ? (names?.[p] ?? p) : p);

function operand(raw: string, item: Item | undefined, names: Names, values: Values): unknown {
  const t = raw.trim();
  if (t.startsWith(":")) {
    if (!values || !(t in values)) throw new Error(`Missing value ${t}`);
    return values[t];
  }
  const m = /^if_not_exists\(\s*([#\w]+)\s*,\s*(:\w+)\s*\)$/.exec(t);
  if (m) {
    const v = item?.[name(m[1]!, names)];
    return v === undefined ? values?.[m[2]!] : v;
  }
  return item?.[name(t, names)];
}

function compare(a: unknown, op: string, b: unknown): boolean {
  if (a === undefined || b === undefined) return false;
  switch (op) {
    case "=":
      return a === b;
    case "<>":
      return a !== b;
    case "<":
      return (a as number) < (b as number);
    case "<=":
      return (a as number) <= (b as number);
    case ">":
      return (a as number) > (b as number);
    case ">=":
      return (a as number) >= (b as number);
  }
  throw new Error(`Unsupported operator ${op}`);
}

/** Strips one pair of parentheses that wraps the whole expression. */
function unwrap(expr: string): string {
  const t = expr.trim();
  if (!t.startsWith("(") || !t.endsWith(")")) return t;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "(") depth++;
    if (t[i] === ")") depth--;
    if (depth === 0 && i < t.length - 1) return t; // the first group closes early: not one wrapper
  }
  return unwrap(t.slice(1, -1));
}

export function evalCondition(expr: string | undefined, item: Item | undefined, names: Names, values: Values): boolean {
  if (!expr) return true;
  const ors = splitTop(unwrap(expr), " OR ");
  if (ors.length > 1) return ors.some((part) => evalCondition(part, item, names, values));
  for (const raw of splitTop(unwrap(expr), " AND ")) {
    const clause = unwrap(raw);
    if (clause.includes(" OR ") || clause !== raw.trim()) {
      if (!evalCondition(clause, item, names, values)) return false;
      continue;
    }
    let m = /^attribute_exists\(\s*([#\w]+)\s*\)$/.exec(clause);
    if (m) {
      if (item?.[name(m[1]!, names)] === undefined) return false;
      continue;
    }
    m = /^attribute_not_exists\(\s*([#\w]+)\s*\)$/.exec(clause);
    if (m) {
      if (item?.[name(m[1]!, names)] !== undefined) return false;
      continue;
    }
    m = /^begins_with\(\s*([#\w]+)\s*,\s*(:\w+)\s*\)$/.exec(clause);
    if (m) {
      const v = item?.[name(m[1]!, names)];
      if (typeof v !== "string" || !v.startsWith(String(values?.[m[2]!]))) return false;
      continue;
    }
    m = /^(.+?)\s*(<>|<=|>=|=|<|>)\s*(.+)$/.exec(clause);
    if (!m) throw new Error(`Unsupported condition: ${clause}`);
    if (!compare(operand(m[1]!, item, names, values), m[2]!, operand(m[3]!, item, names, values))) return false;
  }
  return true;
}

function applyUpdate(item: Item, expr: string, names: Names, values: Values) {
  const sections = expr.split(/\b(SET|ADD|REMOVE)\b/).map((s) => s.trim());
  for (let i = 1; i < sections.length; i += 2) {
    const kind = sections[i]!;
    const body = sections[i + 1] ?? "";
    for (const part of splitTop(body, ",")) {
      if (kind === "REMOVE") {
        delete item[name(part, names)];
      } else if (kind === "ADD") {
        const [p, v] = part.split(/\s+/);
        const key = name(p!, names);
        const add = Number(operand(v!, item, names, values));
        item[key] = Number(item[key] ?? 0) + add;
      } else {
        const eq = part.indexOf("=");
        const target = name(part.slice(0, eq).trim(), names);
        const rhs = part.slice(eq + 1).trim();
        const arith = splitTop(rhs, " + ");
        const minus = arith.length === 1 ? splitTop(rhs, " - ") : null;
        if (arith.length === 2) {
          item[target] =
            Number(operand(arith[0]!, item, names, values)) + Number(operand(arith[1]!, item, names, values));
        } else if (minus && minus.length === 2) {
          item[target] =
            Number(operand(minus[0]!, item, names, values)) - Number(operand(minus[1]!, item, names, values));
        } else {
          item[target] = clone(operand(rhs, item, names, values));
        }
      }
    }
  }
}

export class FakeDynamo {
  readonly items = new Map<string, Item>();
  /** Every command, in order, for assertions. */
  readonly log: string[] = [];
  private failures: { kind: string; error: Error }[] = [];

  /** The next command of `kind` (Get, Put, Update, Delete, TransactWrite, Query) throws `error`. */
  failNext(kind: string, error: Error = new FakeError("InternalServerError", "Injected failure")) {
    this.failures.push({ kind, error });
  }

  get(pk: string, sk: string) {
    return this.items.get(keyOf({ pk, sk }));
  }

  put(item: Item) {
    this.items.set(keyOf(item), clone(item));
  }

  async send(command: { input: Input; constructor: { name: string } }): Promise<Record<string, unknown>> {
    // Yield first: concurrent callers interleave between calls, never inside one.
    await new Promise((r) => setTimeout(r, 0));
    const kind = command.constructor.name.replace(/Command$/, "");
    const input = command.input;
    this.log.push(kind);
    const injected = this.failures.findIndex((f) => f.kind === kind);
    if (injected >= 0) {
      const [f] = this.failures.splice(injected, 1);
      throw f!.error;
    }
    switch (kind) {
      case "Get": {
        const it = this.items.get(keyOf(input.Key!));
        return { Item: it ? clone(it) : undefined };
      }
      case "Put":
      case "Update":
      case "Delete": {
        if (!this.check({ [kind]: input })) {
          throw new FakeError("ConditionalCheckFailedException", "The conditional request failed");
        }
        this.apply({ [kind]: input });
        if (kind === "Update" && input.ReturnValues === "ALL_NEW") {
          return { Attributes: clone(this.items.get(keyOf(input.Key!))) };
        }
        return {};
      }
      case "TransactWrite": {
        const ops = input.TransactItems ?? [];
        const keys = ops.map((op) => keyOf((op.Put?.Item ?? (op.Update ?? op.Delete ?? op.ConditionCheck)!.Key)!));
        if (new Set(keys).size !== keys.length) {
          throw new FakeError(
            "ValidationException",
            "Transaction request cannot include multiple operations on one item",
          );
        }
        const reasons = ops.map((op) => ({ Code: this.check(op) ? "None" : "ConditionalCheckFailed" }));
        if (reasons.some((r) => r.Code !== "None")) {
          throw new FakeError("TransactionCanceledException", "Transaction cancelled", reasons);
        }
        for (const op of ops) this.apply(op);
        return {};
      }
      case "Query":
        return this.query(input);
      default:
        throw new Error(`FakeDynamo does not support ${kind}`);
    }
  }

  private check(op: { Put?: Input; Update?: Input; Delete?: Input; ConditionCheck?: Input }) {
    const input = (op.Put ?? op.Update ?? op.Delete ?? op.ConditionCheck)!;
    const key = keyOf((op.Put ? op.Put.Item : input.Key)!);
    return evalCondition(
      input.ConditionExpression,
      this.items.get(key),
      input.ExpressionAttributeNames,
      input.ExpressionAttributeValues,
    );
  }

  private apply(op: { Put?: Input; Update?: Input; Delete?: Input; ConditionCheck?: Input }) {
    if (op.Put) this.items.set(keyOf(op.Put.Item!), clone(op.Put.Item!));
    else if (op.Delete) this.items.delete(keyOf(op.Delete.Key!));
    else if (op.Update) {
      const k = keyOf(op.Update.Key!);
      const item = clone(this.items.get(k) ?? { ...op.Update.Key });
      applyUpdate(
        item,
        op.Update.UpdateExpression!,
        op.Update.ExpressionAttributeNames,
        op.Update.ExpressionAttributeValues,
      );
      this.items.set(k, item);
    }
  }

  private query(input: Input) {
    const pkAttr = input.IndexName === "gsi1" ? "gsi1pk" : "pk";
    const skAttr = input.IndexName === "gsi1" ? "gsi1sk" : "sk";
    const rows = [...this.items.values()]
      .filter((it) => it[pkAttr] !== undefined)
      .filter((it) =>
        evalCondition(
          input.KeyConditionExpression,
          it,
          input.ExpressionAttributeNames,
          input.ExpressionAttributeValues,
        ),
      )
      .filter((it) =>
        evalCondition(input.FilterExpression, it, input.ExpressionAttributeNames, input.ExpressionAttributeValues),
      )
      .toSorted((a, b) => String(a[skAttr]).localeCompare(String(b[skAttr])));
    if (input.ScanIndexForward === false) rows.reverse();
    let start = 0;
    if (input.ExclusiveStartKey) {
      const after = keyOf(input.ExclusiveStartKey);
      start = rows.findIndex((r) => keyOf(r) === after) + 1;
    }
    const page = input.Limit ? rows.slice(start, start + input.Limit) : rows.slice(start);
    const last = page.at(-1);
    const more = input.Limit !== undefined && start + page.length < rows.length;
    const lastKey =
      more && last ? { pk: last.pk, sk: last.sk, [pkAttr]: last[pkAttr], [skAttr]: last[skAttr] } : undefined;
    return { Items: page.map(clone), LastEvaluatedKey: lastKey };
  }
}

/** The fake, typed as the real document client for code under test. */
export function fakeDoc() {
  const fake = new FakeDynamo();
  return { fake, doc: fake as unknown as Doc };
}
