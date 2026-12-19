import { decideNeed, type ForecastSnapshot, type NeedRecord } from "@blanketrun/domain";
import { describe, expect, test } from "bun:test";

import {
  COLD_WAVE_LOCK,
  ColdWaveIncompleteError,
  hourBucket,
  runColdWave,
  type ColdWaveDeps,
} from "../src/cold-wave/run";
import { dynamoForecastStore, dynamoNeedRepo, dynamoRunLog, dynamoShelterRepo } from "../src/store/dynamo";
import { LeaseLostError, lockKey, withLock } from "../src/store/lease-lock";
import { fakeDoc } from "./fake-dynamo";

import type { FetchLike, ForecastStore } from "../src/forecast/open-meteo";
import type {
  NeedRepo,
  RunLog,
  RunRecord,
  ShelterForecastSummary,
  ShelterProfile,
  ShelterRepo,
} from "../src/store/types";

const NOW = Date.parse("2026-12-19T06:30:00.000Z"); // 12:00 in Delhi

function openMeteoBody(lat: number, lng: number, temp: (hour: number) => number | null) {
  const time: string[] = [];
  const temps: (number | null)[] = [];
  for (let i = 0; i < 72; i++) {
    const d = new Date(Date.UTC(2026, 11, 19, i));
    time.push(d.toISOString().slice(0, 16));
    temps.push(temp(i));
  }
  return {
    latitude: lat,
    longitude: lng,
    timezone: "Asia/Kolkata",
    utc_offset_seconds: 19_800,
    hourly: { time, temperature_2m: temps, precipitation: temps.map(() => 0), snowfall: temps.map(() => 0) },
  };
}

function memory() {
  const profiles = new Map<string, ShelterProfile>();
  const summaries = new Map<string, ShelterForecastSummary>();
  const needs = new Map<string, NeedRecord>();
  const forecasts = new Map<string, ForecastSnapshot>();
  const runRecords = new Map<string, RunRecord>();
  const writes = { create: 0, replace: 0 };

  const shelters: ShelterRepo = {
    list: async () => [...profiles.values()],
    create: async () => "ok",
    setPinHash: async () => true,
    get: async (id) => profiles.get(id) ?? null,
    saveForecastSummary: async (id, s) => void summaries.set(id, s),
    updateProfile: async () => true,
    updateCounts: async () => true,
  };
  const needRepo: NeedRepo = {
    get: async (id, p) => needs.get(`${id}#${p}`) ?? null,
    create: async (r) => {
      const k = `${r.shelterId}#${r.periodKey}`;
      if (needs.has(k)) return "exists";
      writes.create++;
      needs.set(k, r);
      return "ok";
    },
    replace: async (r, rev) => {
      const k = `${r.shelterId}#${r.periodKey}`;
      if (needs.get(k)?.revision !== rev) return "conflict";
      writes.replace++;
      needs.set(k, r);
      return "ok";
    },
  };
  const store: ForecastStore = {
    get: async (k) => forecasts.get(k) ?? null,
    put: async (k, s) => void forecasts.set(k, s),
  };
  const runs: RunLog = {
    get: async (job, bucket) => runRecords.get(`${job}#${bucket}`) ?? null,
    begin: async (job, bucket, at) => {
      const prev = runRecords.get(`${job}#${bucket}`);
      runRecords.set(`${job}#${bucket}`, {
        job,
        bucket,
        status: "RUNNING",
        attempts: (prev?.attempts ?? 0) + 1,
        startedAt: at,
      });
    },
    finish: async (job, bucket, outcome, at) => {
      const prev = runRecords.get(`${job}#${bucket}`);
      runRecords.set(`${job}#${bucket}`, {
        job,
        bucket,
        attempts: prev?.attempts ?? 0,
        startedAt: prev?.startedAt ?? at,
        ...outcome,
        finishedAt: at,
      });
    },
  };
  return { profiles, summaries, needs, forecasts, writes, shelters, needRepo, store, runs, runRecords };
}

function shelter(id: string, lat: number | null, lng: number | null, occupancy = 54): ShelterProfile {
  return {
    shelterId: id,
    name: id,
    district: null,
    capacity: null,
    active: true,
    latitude: lat,
    longitude: lng,
    occupancy,
    stock: { BLANKET: 40, JACKET: 10 },
    inbound: { BLANKET: 0, JACKET: 0 },
    lastVerifiedAt: null,
    version: 1,
  };
}

function deps(m: ReturnType<typeof memory>, fetch: FetchLike): ColdWaveDeps {
  return {
    shelters: m.shelters,
    needs: m.needRepo,
    forecasts: m.store,
    runs: m.runs,
    alerts: null,
    fetch,
    timeoutMs: 1000,
    reuseMinutes: 50,
  };
}

const okFetch =
  (temp: (h: number) => number | null = () => 6, calls: string[] = []): FetchLike =>
  async (url) => {
    calls.push(url);
    const u = new URL(url);
    return {
      ok: true,
      status: 200,
      json: async () =>
        openMeteoBody(Number(u.searchParams.get("latitude")), Number(u.searchParams.get("longitude")), temp),
    };
  };

describe("hourly cold-wave run", () => {
  test("creates suggestions, then a repeated delivery in the same hour is a no-op", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23));
    const calls: string[] = [];
    const first = await runColdWave(
      deps(
        m,
        okFetch(() => 6, calls),
      ),
      NOW,
    );
    expect(first).toMatchObject({ created: 1, failed: 0, forecastRequests: 1 });
    expect(m.needs.get("pinecrest#2026-12-19")!.items.BLANKET.suggested).toBe(68);
    expect(m.summaries.get("pinecrest")).toMatchObject({ status: "OK", minTemperatureC: 6, origin: "network" });

    const again = await runColdWave(
      deps(
        m,
        okFetch(() => 6, calls),
      ),
      NOW + 60_000,
    );
    expect(again.skippedRun).toBe(true);
    expect(calls).toHaveLength(1);
  });

  test("next hour with unchanged inputs writes nothing and reuses the stored forecast", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23));
    const calls: string[] = [];
    await runColdWave(
      {
        ...deps(
          m,
          okFetch(() => 6, calls),
        ),
        reuseMinutes: 90,
      },
      NOW,
    );
    const next = await runColdWave(
      {
        ...deps(
          m,
          okFetch(() => 6, calls),
        ),
        reuseMinutes: 90,
      },
      NOW + 3_600_000,
    );
    expect(next).toMatchObject({ skippedRun: false, unchanged: 1, forecastRequests: 0 });
    expect(calls).toHaveLength(1);
    expect(m.writes).toEqual({ create: 1, replace: 0 });
  });

  test("a shelter's decision survives a recalculation", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23));
    await runColdWave(deps(m, okFetch()), NOW);
    const k = "pinecrest#2026-12-19";
    m.needs.set(k, decideNeed(m.needs.get(k)!, "BLANKET", { kind: "edit", quantity: 30 }, "liaison", "t"));
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23, 70)); // occupancy rose
    const r = await runColdWave(deps(m, okFetch()), NOW + 3_600_000);
    expect(r.updated).toBe(1);
    expect(m.needs.get(k)!.items.BLANKET).toMatchObject({ approved: 30, status: "EDITED", suggested: 100 });
  });

  test("partial failure: one shelter without coordinates and one network failure do not block others", async () => {
    const m = memory();
    m.profiles.set("ok", shelter("ok", 28.65, 77.23));
    m.profiles.set("nocoords", shelter("nocoords", null, null));
    m.profiles.set("faraway", shelter("faraway", 34.08, 74.8));
    const failing: FetchLike = async (url) => {
      if (url.includes("latitude=34.08")) return { ok: false, status: 503, json: async () => ({}) };
      return okFetch()(url);
    };
    // The run finishes every shelter it can, records PARTIAL, then fails visibly so it is retried.
    const err = await runColdWave(deps(m, failing), NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ColdWaveIncompleteError);
    expect((err as ColdWaveIncompleteError).summary).toMatchObject({
      created: 1,
      skipped: 2,
      failed: 0,
      forecastUnavailable: 1,
    });
    expect(m.summaries.get("nocoords")?.origin).toBe("no-coordinates");
    expect(m.summaries.get("faraway")?.status).toBe("NO_FORECAST");
    expect(m.runRecords.get(`cold-wave#${hourBucket(NOW)}`)).toMatchObject({
      status: "PARTIAL",
      failures: ["faraway: no forecast"],
    });

    // The retry (same hour) is not suppressed, and once the forecast is back it succeeds.
    const retry = await runColdWave(deps(m, okFetch()), NOW + 120_000);
    expect(retry).toMatchObject({ skippedRun: false, created: 1, unchanged: 1, forecastUnavailable: 0 });
    expect(m.runRecords.get(`cold-wave#${hourBucket(NOW)}`)).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
  });

  test("a failing shelter write is recorded and retried; the others are kept", async () => {
    const m = memory();
    m.profiles.set("a", shelter("a", 28.65, 77.23));
    m.profiles.set("b", shelter("b", 28.7, 77.3));
    const create = m.needRepo.create.bind(m.needRepo);
    let failB = true;
    m.needRepo.create = async (r, g) => {
      if (r.shelterId === "b" && failB) throw new Error("throttled");
      return create(r, g);
    };
    const err = await runColdWave(deps(m, okFetch()), NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ColdWaveIncompleteError);
    expect(m.needs.has("a#2026-12-19")).toBe(true);
    expect(m.runRecords.get(`cold-wave#${hourBucket(NOW)}`)?.failures).toEqual(["b: Error"]);

    failB = false;
    const retry = await runColdWave(deps(m, okFetch()), NOW + 60_000);
    expect(retry).toMatchObject({ created: 1, unchanged: 1, failed: 0 });
    // No duplicate suggestion for a: one record, written once.
    expect(m.writes.create).toBe(2);
  });

  test("every shelter failing records FAILED", async () => {
    const m = memory();
    m.profiles.set("a", shelter("a", 28.65, 77.23));
    m.needRepo.create = async () => {
      throw new Error("down");
    };
    const failed = await runColdWave(deps(m, okFetch()), NOW).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ColdWaveIncompleteError);
    expect(m.runRecords.get(`cold-wave#${hourBucket(NOW)}`)?.status).toBe("FAILED");
  });

  test("the cold-wave alert is marked sent only after it was sent, so a failed send is retried", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23, 120));
    // Mild tonight, then a hard drop: the policy raises a campaign for the colder night.
    const cold = okFetch((h) => (h < 36 ? 8 : -6));
    const sent: string[] = [];
    let fail = true;
    const alerts = {
      publish: async (subject: string) => {
        if (fail) throw new Error("SNS down");
        sent.push(subject);
      },
    };
    const err = await runColdWave({ ...deps(m, cold), alerts }, NOW).catch((e: unknown) => e);
    expect((err as ColdWaveIncompleteError).summary.alert).toBe("failed");
    fail = false;
    const retry = await runColdWave({ ...deps(m, cold), alerts }, NOW + 60_000);
    expect(retry.alert).toBe("sent");
    const later = await runColdWave({ ...deps(m, cold), alerts }, NOW + 3_600_000);
    expect(later.alert).toBe("already-sent");
    expect(sent).toHaveLength(1);
  });

  test("stops starting new shelters when told to, and records PARTIAL", async () => {
    const m = memory();
    for (const id of ["a", "b", "c"]) m.profiles.set(id, shelter(id, 28.65, 77.23));
    let budget = 2;
    const err = await runColdWave(deps(m, okFetch()), NOW, {
      control: { canContinue: () => budget-- > 0, guard: () => undefined },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ColdWaveIncompleteError);
    expect((err as ColdWaveIncompleteError).summary.notStarted).toBeGreaterThan(0);
    expect(m.runRecords.get(`cold-wave#${hourBucket(NOW)}`)?.status).toBe("PARTIAL");
  });

  test("a failed fetch falls back to a stored forecast that has not expired", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23));
    await runColdWave(deps(m, okFetch()), NOW);
    const down: FetchLike = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const r = await runColdWave(deps(m, down), NOW + 2 * 3_600_000);
    expect(r.failed).toBe(0);
    expect(m.summaries.get("pinecrest")?.origin).toBe("stale-fallback");
  });

  test("missing hourly temperatures do not create suggestions", async () => {
    const m = memory();
    m.profiles.set("pinecrest", shelter("pinecrest", 28.65, 77.23));
    const r = await runColdWave(
      deps(
        m,
        okFetch(() => null),
      ),
      NOW,
    );
    expect(r).toMatchObject({ created: 0, skipped: 1 });
    expect(m.summaries.get("pinecrest")?.status).toBe("INSUFFICIENT_DATA");
  });

  test("hour buckets", () => {
    expect(hourBucket(NOW)).toBe("2026-12-19T06");
  });
});

describe("cold-wave run under the lease, against the DynamoDB layer", () => {
  const T = "blanketrun";
  function dynamoDeps(doc: ReturnType<typeof fakeDoc>["doc"], fetch: FetchLike): ColdWaveDeps {
    return {
      shelters: dynamoShelterRepo(doc, T),
      needs: dynamoNeedRepo(doc, T),
      forecasts: dynamoForecastStore(doc, T),
      runs: dynamoRunLog(doc, T),
      alerts: null,
      fetch,
      timeoutMs: 1000,
      reuseMinutes: 50,
    };
  }
  async function seed(doc: ReturnType<typeof fakeDoc>["doc"]) {
    await dynamoShelterRepo(doc, T).create(
      {
        shelterId: "pinecrest",
        name: "Pinecrest",
        district: "North",
        latitude: 28.65,
        longitude: 77.23,
        occupancy: 54,
      },
      new Date(NOW).toISOString(),
    );
  }

  test("two concurrent invocations: one runs, the other finds the lease busy", async () => {
    const { doc, fake } = fakeDoc();
    await seed(doc);
    const calls: string[] = [];
    const invoke = () =>
      withLock(doc, T, COLD_WAVE_LOCK, (lease) =>
        runColdWave(
          dynamoDeps(
            doc,
            okFetch(() => 6, calls),
          ),
          NOW,
          { control: { canContinue: () => lease.held(), guard: () => lease.condition() } },
        ),
      );
    const [a, b] = await Promise.all([invoke(), invoke()]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(fake.get("SHELTER#pinecrest", "NEED#2026-12-19")).toBeDefined();
    expect(fake.get("RUN#cold-wave", hourBucket(NOW))?.status).toBe("SUCCEEDED");

    // A later duplicate delivery in the same hour is a no-op.
    const again = await invoke();
    expect(again.ok && again.value.skippedRun).toBe(true);
  });

  test("a worker that lost its lease cannot write need records", async () => {
    const { doc, fake } = fakeDoc();
    await seed(doc);
    const err = await withLock(doc, T, COLD_WAVE_LOCK, (lease) =>
      runColdWave(dynamoDeps(doc, okFetch()), NOW, {
        control: {
          canContinue: () => true,
          guard: () => {
            // Simulate a long pause: another worker took the lease over in the meantime.
            fake.put({ ...lockKey(COLD_WAVE_LOCK), owner: "newer", fence: 99, expiresAt: Date.now() + 60_000 });
            return lease.condition();
          },
        },
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LeaseLostError);
    expect(fake.get("SHELTER#pinecrest", "NEED#2026-12-19")).toBeUndefined();
    // Our cleanup never touched the newer holder's lock.
    expect(fake.get(`LOCK#${COLD_WAVE_LOCK}`, "LOCK")?.owner).toBe("newer");
  });
});
