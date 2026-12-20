import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { conditionalWrite, GUARD_CONFLICT_RETRIES, setGuardConflictDelayForTests } from "../src/store/dynamo";
import { LeaseLostError, leaseCondition } from "../src/store/lease-lock";

import type { Doc } from "../src/store/dynamo";

/** A TransactionCanceledException as the SDK raises it. */
function cancelled(...codes: string[]) {
  const err = new Error("Transaction cancelled") as Error & { CancellationReasons: { Code: string }[] };
  err.name = "TransactionCanceledException";
  err.CancellationReasons = codes.map((Code) => ({ Code }));
  return err;
}

/** The error a call throws, or null. */
async function thrown(p: Promise<unknown>) {
  try {
    await p;
    return null;
  } catch (err) {
    return err as Error;
  }
}

/** A client whose transactions fail with the given errors, in order, then succeed. */
function stubDoc(errors: Error[]) {
  let calls = 0;
  const doc = {
    send: async () => {
      const err = errors[calls++];
      if (err) throw err;
      return {};
    },
  } as unknown as Doc;
  return { doc, calls: () => calls };
}

const guard = leaseCondition("t", { name: "cold-wave", owner: "w1", fence: 3, expiresAt: 0 } as never, 0);
const op = {
  Put: { TableName: "t", Item: { pk: "SHELTER#a", sk: "NEED#2026-12-20" }, ConditionExpression: "revision = :r" },
};

describe("fenced writes under contention", () => {
  beforeAll(() => setGuardConflictDelayForTests(() => 0));
  afterAll(() => setGuardConflictDelayForTests((a) => 40 * 2 ** a + Math.random() * 60));

  test("a conflict on the shared lock item is retried, and the write lands (live failure 2026-12-20)", async () => {
    const s = stubDoc([cancelled("TransactionConflict", "None"), cancelled("TransactionConflict", "None")]);
    expect(await conditionalWrite(s.doc, op as never, guard)).toBe(true);
    expect(s.calls()).toBe(3);
  });

  test("it gives up after a bounded number of retries", async () => {
    const s = stubDoc(Array.from({ length: 20 }, () => cancelled("TransactionConflict", "None")));
    expect((await thrown(conditionalWrite(s.doc, op as never, guard)))?.message).toBe("Transaction cancelled");
    expect(s.calls()).toBe(GUARD_CONFLICT_RETRIES + 1);
  });

  test("a lost lease is never retried", async () => {
    const s = stubDoc([cancelled("ConditionalCheckFailed", "None")]);
    expect(await thrown(conditionalWrite(s.doc, op as never, guard))).toBeInstanceOf(LeaseLostError);
    expect(s.calls()).toBe(1);
  });

  test("the write's own failed condition is reported, not retried", async () => {
    const s = stubDoc([cancelled("None", "ConditionalCheckFailed")]);
    expect(await conditionalWrite(s.doc, op as never, guard)).toBe(false);
    expect(s.calls()).toBe(1);
  });
});
