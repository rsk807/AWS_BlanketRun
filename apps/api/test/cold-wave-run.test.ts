import { decideNeed, type ForecastSnapshot, type NeedRecord } from "@blanketrun/domain";
import { describe, expect, test } from "bun:test";

import { hourBucket, runColdWave, type ColdWaveDeps } from "../src/cold-wave/run";

import type { FetchLike, ForecastStore } from "../src/forecast/open-meteo";
import type { NeedRepo, RunLock, ShelterForecastSummary, ShelterProfile, ShelterRepo } from "../src/store/types";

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
  const locks = new Set<string>();
  const writes = { create: 0, replace: 0 };

  const shelters: ShelterRepo = {
    list: async () => [...profiles.values()],
    create: async () => "ok",
    setPinHash: async () => true,
    get: async (id) => profiles.get(id) ?? null,
    saveForecastSummary: async (id, s) => void summaries.set(id, s),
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
  const lock: RunLock = {
    acquire: async (job, bucket) => {
      const k = `${job}#${bucket}`;
      if (locks.has(k)) return false;
      locks.add(k);
      return true;
    },
  };
  return { profiles, summaries, needs, forecasts, writes, shelters, needRepo, store, lock };
}

function shelter(id: string, lat: number | null, lng: number | null, occupancy = 54): ShelterProfile {
  return {
    shelterId: id,
    name: id,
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
    lock: m.lock,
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
    const r = await runColdWave(deps(m, failing), NOW);
    expect(r).toMatchObject({ created: 1, skipped: 2, failed: 0 });
    expect(m.summaries.get("nocoords")?.origin).toBe("no-coordinates");
    expect(m.summaries.get("faraway")?.status).toBe("NO_FORECAST");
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
