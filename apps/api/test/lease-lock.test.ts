import { PutCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, test } from "bun:test";

import {
  LeaseLostError,
  acquireLock,
  cancellationCodes,
  leaseCondition,
  lockKey,
  releaseLock,
  renewLock,
  withLock,
} from "../src/store/lease-lock";
import { fakeDoc, FakeError } from "./fake-dynamo";

const T = "blanketrun";

/** A controllable clock shared by every "worker" in a test. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("acquire", () => {
  test("two workers race for one lock: exactly one wins", async () => {
    const { doc } = fakeDoc();
    const c = clock();
    const results = await Promise.all(Array.from({ length: 8 }, () => acquireLock(doc, T, "job", { now: c.now })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "busy")).toBe(true);
  });

  test("an expired lease can be taken over, with a larger fencing token", async () => {
    const { doc, fake } = fakeDoc();
    const c = clock();
    const first = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 10_000 });
    expect(first.ok).toBe(true);
    expect((await acquireLock(doc, T, "job", { now: c.now })).ok).toBe(false);
    c.advance(10_001);
    const second = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 10_000 });
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) throw new Error("unreachable");
    expect(second.lease.fence).toBeGreaterThan(first.lease.fence);
    expect(second.lease.owner).not.toBe(first.lease.owner);
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBe(second.lease.owner);
  });

  test("does not depend on TTL: an expired item that still exists is taken over", async () => {
    const { doc, fake } = fakeDoc();
    fake.put({ ...lockKey("job"), owner: "ghost", expiresAt: 5, fence: 41, ttl: 1 });
    const got = await acquireLock(doc, T, "job", { now: () => 10 });
    expect(got.ok && got.lease.fence).toBe(42);
  });

  test("bounded retries with backoff, then busy", async () => {
    const { doc } = fakeDoc();
    const c = clock();
    await acquireLock(doc, T, "job", { now: c.now });
    const sleeps: number[] = [];
    const got = await acquireLock(doc, T, "job", {
      now: c.now,
      retries: 3,
      baseDelayMs: 100,
      maxDelayMs: 250,
      random: () => 0.999,
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(got.ok).toBe(false);
    expect(sleeps).toEqual([99, 199, 249]);
  });

  test("a retry succeeds once the holder lets go", async () => {
    const { doc } = fakeDoc();
    const c = clock();
    const held = await acquireLock(doc, T, "job", { now: c.now });
    if (!held.ok) throw new Error("unreachable");
    const got = await acquireLock(doc, T, "job", {
      now: c.now,
      retries: 2,
      sleep: async () => {
        await releaseLock(doc, T, held.lease);
      },
    });
    expect(got.ok).toBe(true);
  });

  test("genuine database errors propagate", async () => {
    const { doc, fake } = fakeDoc();
    fake.failNext("Update", new FakeError("ProvisionedThroughputExceededException", "slow down"));
    const err = await acquireLock(doc, T, "job").catch((e: unknown) => e);
    expect((err as Error).message).toBe("slow down");
  });
});

describe("renew and release", () => {
  test("the owner can renew; a stale owner cannot", async () => {
    const { doc } = fakeDoc();
    const c = clock();
    const a = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 10_000 });
    if (!a.ok) throw new Error("unreachable");
    c.advance(5_000);
    const renewed = await renewLock(doc, T, a.lease, { now: c.now, leaseMs: 10_000 });
    expect(renewed?.deadline).toBe(c.now() + 10_000);

    c.advance(10_001);
    const b = await acquireLock(doc, T, "job", { now: c.now });
    expect(b.ok).toBe(true);
    expect(await renewLock(doc, T, a.lease, { now: c.now })).toBeNull();
  });

  test("a previous owner cannot release the replacement's lock", async () => {
    const { doc, fake } = fakeDoc();
    const c = clock();
    const a = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 1_000 });
    c.advance(1_001);
    const b = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 1_000 });
    if (!a.ok || !b.ok) throw new Error("unreachable");
    expect(await releaseLock(doc, T, a.lease)).toBe("not-owner");
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBe(b.lease.owner);
    expect(await releaseLock(doc, T, b.lease)).toBe("released");
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBeUndefined();
    // The fence survives release, so the next holder still gets a larger token.
    const next = await acquireLock(doc, T, "job", { now: c.now });
    expect(next.ok && next.lease.fence).toBe(3);
  });
});

describe("fenced writes", () => {
  const write = (doc: ReturnType<typeof fakeDoc>["doc"], cond: ReturnType<typeof leaseCondition>, v: string) =>
    doc.send(
      new TransactWriteCommand({ TransactItems: [cond, { Put: { TableName: T, Item: { pk: "X", sk: "X", v } } }] }),
    );

  test("a worker that lost its lease cannot commit a protected write", async () => {
    const { doc, fake } = fakeDoc();
    const c = clock();
    const a = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 1_000 });
    if (!a.ok) throw new Error("unreachable");
    await write(doc, leaseCondition(T, a.lease, c.now()), "a1");

    // a pauses (GC, slow network) past its lease; b takes over.
    c.advance(1_500);
    const b = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 1_000 });
    if (!b.ok) throw new Error("unreachable");

    const err = await write(doc, leaseCondition(T, a.lease, c.now()), "a2").catch((e: unknown) => e);
    expect(cancellationCodes(err)?.[0]).toBe("ConditionalCheckFailed");
    await write(doc, leaseCondition(T, b.lease, c.now()), "b1");
    expect(fake.get("X", "X")?.v).toBe("b1");
  });

  test("an expired lease nobody took over still cannot write", async () => {
    const { doc } = fakeDoc();
    const c = clock();
    const a = await acquireLock(doc, T, "job", { now: c.now, leaseMs: 1_000 });
    if (!a.ok) throw new Error("unreachable");
    c.advance(1_001);
    const err = await write(doc, leaseCondition(T, a.lease, c.now()), "late").catch((e: unknown) => e);
    expect(cancellationCodes(err)?.[0]).toBe("ConditionalCheckFailed");
  });
});

describe("withLock", () => {
  test("runs, then releases", async () => {
    const { doc, fake } = fakeDoc();
    const r = await withLock(doc, T, "job", async (ctx) => {
      expect(fake.get("LOCK#job", "LOCK")?.owner).toBe(ctx.lease.owner);
      return 7;
    });
    expect(r).toEqual({ ok: true, value: 7, fence: 1 });
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBeUndefined();
  });

  test("busy: the function does not run", async () => {
    const { doc } = fakeDoc();
    await acquireLock(doc, T, "job");
    let ran = false;
    const r = await withLock(doc, T, "job", async () => {
      ran = true;
    });
    expect(r).toEqual({ ok: false, reason: "busy" });
    expect(ran).toBe(false);
  });

  test("releases after an exception and rethrows it", async () => {
    const { doc, fake } = fakeDoc();
    const err = await withLock(doc, T, "job", async () => {
      throw new Error("boom");
    }).catch((e: unknown) => e);
    expect((err as Error).message).toBe("boom");
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBeUndefined();
    expect((await acquireLock(doc, T, "job")).ok).toBe(true);
  });

  test("a release failure does not hide the job's result", async () => {
    const { doc, fake } = fakeDoc();
    const r = await withLock(doc, T, "job", async () => {
      fake.failNext("Update");
      return "done";
    });
    expect(r.ok && r.value).toBe("done");
  });

  test("a long job keeps its lease through renewals", async () => {
    const { doc, fake } = fakeDoc();
    const r = await withLock(
      doc,
      T,
      "job",
      async (ctx) => {
        const firstExpiry = Number(fake.get("LOCK#job", "LOCK")?.expiresAt);
        // Real time: the lease is 1 s, the job runs 2.5 s, renewing every 200 ms.
        for (let i = 0; i < 10; i++) {
          await new Promise((res) => setTimeout(res, 250));
          ctx.assertHeld();
        }
        expect(Number(fake.get("LOCK#job", "LOCK")?.expiresAt)).toBeGreaterThan(firstExpiry + 1_000);
        // Another worker still cannot get in.
        expect((await acquireLock(doc, T, "job")).ok).toBe(false);
        return "finished";
      },
      { leaseMs: 1_000, heartbeatMs: 200, safetyMarginMs: 100 },
    );
    expect(r.ok && r.value).toBe("finished");
  });

  test("losing the lease mid-job aborts the signal and stops further work", async () => {
    const { doc, fake } = fakeDoc();
    let steps = 0;
    const promise = withLock(
      doc,
      T,
      "job",
      async (ctx) => {
        // Someone forcibly takes the lock over (e.g. our lease lapsed during a long pause).
        fake.put({ ...lockKey("job"), owner: "intruder", expiresAt: Date.now() + 60_000, fence: 99 });
        while (true) {
          await new Promise((res) => setTimeout(res, 50));
          ctx.assertHeld();
          steps++;
          if (steps > 100) return "should not get here";
        }
      },
      { leaseMs: 1_000, heartbeatMs: 100, safetyMarginMs: 100 },
    );
    const err = await promise.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LeaseLostError);
    expect(steps).toBeLessThan(10);
    // The intruder's lock is untouched by our cleanup.
    expect(fake.get("LOCK#job", "LOCK")?.owner).toBe("intruder");
  });

  test("renewal never resurrects a released lease", async () => {
    const { doc, fake } = fakeDoc();
    await withLock(doc, T, "job", async () => new Promise((res) => setTimeout(res, 120)), {
      leaseMs: 1_000,
      heartbeatMs: 50,
    });
    await new Promise((res) => setTimeout(res, 150));
    const item = fake.get("LOCK#job", "LOCK");
    expect(item?.owner).toBeUndefined();
    expect(item?.expiresAt).toBe(0);
  });

  test("the lock item is ordinary table data, not a second table", async () => {
    const { doc, fake } = fakeDoc();
    await doc.send(new PutCommand({ TableName: T, Item: { pk: "OTHER", sk: "X" } }));
    await withLock(doc, T, "cold-wave-demand", async () => null);
    expect(fake.get("LOCK#cold-wave-demand", "LOCK")?.lockName).toBe("cold-wave-demand");
  });
});
