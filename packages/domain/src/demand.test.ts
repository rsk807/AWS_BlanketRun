import { describe, expect, test } from "bun:test";

import { DEFAULT_DEMAND_POLICY, bandForTemperature, validatePolicy } from "./demand-policy";
import { runShelterEngine } from "./engine";
import { forecastCacheKey, forecastFreshness, parseOpenMeteoForecast, upcomingNights } from "./forecast";
import { decideNeed, outstandingForItem, suggestionChangedSinceDecision } from "./need-record";
import { assessUrgency, calculateShelterDemand } from "./shelter-demand";
import { IST, localToUtcMs, makeSnapshot, temps72 } from "./test-helpers";

const none = { BLANKET: 0, JACKET: 0 };

describe("temperature bands", () => {
  test("above 15°C: 1 blanket, 0 jackets", () => {
    const c = calculateShelterDemand({ occupancy: 10, existing: none }, 15.1);
    expect(c.band).toBe("mild");
    expect(c.items.BLANKET.required).toBe(10);
    expect(c.items.JACKET.required).toBe(0);
  });
  test("exactly 15°C is in the 8–15 band", () => {
    expect(bandForTemperature(15).id).toBe("cold");
    const c = calculateShelterDemand({ occupancy: 10, existing: none }, 15);
    expect(c.items.BLANKET.required).toBe(20);
    expect(c.items.JACKET.required).toBe(0);
  });
  test("between 8 and 15°C: 2 blankets, 0 jackets", () => {
    const c = calculateShelterDemand({ occupancy: 7, existing: none }, 11.4);
    expect(c.items.BLANKET.required).toBe(14);
    expect(c.items.JACKET.required).toBe(0);
  });
  test("exactly 8°C is in the 8–15 band", () => {
    expect(bandForTemperature(8).id).toBe("cold");
  });
  test("below 8°C: 2 blankets, 1 jacket", () => {
    const c = calculateShelterDemand({ occupancy: 54, existing: none }, 7.9);
    expect(c.band).toBe("severe");
    expect(c.items.BLANKET.required).toBe(108);
    expect(c.items.JACKET.required).toBe(54);
  });
  test("zero occupancy needs nothing", () => {
    const c = calculateShelterDemand({ occupancy: 0, existing: none }, -3);
    expect(c.items.BLANKET.required).toBe(0);
    expect(c.items.BLANKET.shortfall).toBe(0);
    expect(assessUrgency(c).level).toBe("NORMAL");
  });
  test("existing stock above the requirement never goes negative", () => {
    const c = calculateShelterDemand({ occupancy: 10, existing: { BLANKET: 50, JACKET: 30 } }, 2);
    expect(c.items.BLANKET.shortfall).toBe(0);
    expect(c.items.JACKET.shortfall).toBe(0);
  });
  test("invalid inputs are treated as zero, not NaN", () => {
    const c = calculateShelterDemand({ occupancy: Number.NaN, existing: { BLANKET: -4, JACKET: 2 } }, 5);
    expect(c.items.BLANKET.required).toBe(0);
    expect(c.items.BLANKET.existing).toBe(0);
  });
  test("the default policy is valid and a broken one is reported", () => {
    expect(validatePolicy(DEFAULT_DEMAND_POLICY)).toEqual([]);
    // Untrusted input: missing or mistyped fields are refused, never passed on as NaN.
    expect(validatePolicy({}).length).toBeGreaterThan(0);
    expect(validatePolicy(null).length).toBeGreaterThan(0);
    expect(
      validatePolicy({ ...DEFAULT_DEMAND_POLICY, forecast: { ...DEFAULT_DEMAND_POLICY.forecast, nightStartHour: "x" } })
        .length,
    ).toBeGreaterThan(0);
    expect(
      validatePolicy({
        ...DEFAULT_DEMAND_POLICY,
        bands: DEFAULT_DEMAND_POLICY.bands.map((b, i) => (i === 0 ? { ...b, perPerson: { BLANKET: "1" } } : b)),
      }).length,
    ).toBeGreaterThan(0);
    const broken = { ...DEFAULT_DEMAND_POLICY, bands: DEFAULT_DEMAND_POLICY.bands.slice(0, 2) };
    expect(validatePolicy(broken).length).toBeGreaterThan(0);
  });
});

describe("urgency", () => {
  test("a cold night with enough stock is NORMAL, not Critical", () => {
    const c = calculateShelterDemand({ occupancy: 20, existing: { BLANKET: 40, JACKET: 20 } }, -2);
    expect(assessUrgency(c).level).toBe("NORMAL");
  });
  test("a severe night with most of the requirement uncovered is CRITICAL", () => {
    const c = calculateShelterDemand({ occupancy: 20, existing: { BLANKET: 5, JACKET: 0 } }, 4);
    expect(assessUrgency(c).level).toBe("CRITICAL");
  });
  test("inbound deliveries lower urgency", () => {
    const c = calculateShelterDemand({ occupancy: 20, existing: { BLANKET: 5, JACKET: 0 } }, 4);
    expect(assessUrgency(c, { BLANKET: 35, JACKET: 20 }).level).toBe("NORMAL");
    expect(assessUrgency(c, { BLANKET: 30, JACKET: 15 }).level).toBe("HIGH"); // 5 + 5 uncovered → jacket 25%
  });
  test("a mild night with a small gap is ELEVATED", () => {
    const c = calculateShelterDemand({ occupancy: 20, existing: { BLANKET: 18, JACKET: 0 } }, 17);
    expect(assessUrgency(c).level).toBe("ELEVATED");
  });
});

describe("forecast night selection", () => {
  // Hour 0 = 2026-12-19 00:00 local. Tonight runs 18:00 (hour 18) to 08:00 (hour 32).
  const snapshot = makeSnapshot("2026-12-19", temps72(14, { 20: 9, 29: 6.5, 31: 7, 40: 12 }));

  test("at noon, tonight is the coming evening and its minimum is the coldest hour", () => {
    const [tonight] = upcomingNights(snapshot, localToUtcMs("2026-12-19T12:00"));
    expect(tonight!.periodKey).toBe("2026-12-19");
    expect(tonight!.minTemperatureC).toBe(6.5);
    expect(tonight!.minAtLocal).toBe("2026-12-20T05:00");
    expect(tonight!.expectedHours).toBe(14);
    expect(tonight!.status).toBe("OK");
  });
  test("at 02:00 the night in progress is used, counting only hours still ahead", () => {
    const [current] = upcomingNights(snapshot, localToUtcMs("2026-12-20T02:00"));
    expect(current!.periodKey).toBe("2026-12-19");
    expect(current!.expectedHours).toBe(6);
    expect(current!.minTemperatureC).toBe(6.5);
  });
  test("the current temperature is not used blindly", () => {
    // At 21:00 the 20:00 reading (9°C) is in the past; the dawn low still counts.
    const [n] = upcomingNights(snapshot, localToUtcMs("2026-12-19T21:00"));
    expect(n!.minTemperatureC).toBe(6.5);
  });
  test("missing hours are tolerated, mostly-missing data is flagged", () => {
    const sparse = makeSnapshot(
      "2026-12-19",
      temps72(10, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [19 + i, null]))),
    );
    const [n] = upcomingNights(sparse, localToUtcMs("2026-12-19T12:00"));
    expect(n!.status).toBe("INSUFFICIENT_DATA");
  });
  test("each location uses its own timezone", () => {
    const utcSnapshot = makeSnapshot("2026-12-19", temps72(14, { 20: 3 }), { offsetSeconds: 0 });
    // 13:00 UTC is 18:30 IST but still afternoon in UTC.
    const now = Date.parse("2026-12-19T13:00:00Z");
    expect(upcomingNights(utcSnapshot, now)[0]!.minTemperatureC).toBe(3);
    expect(upcomingNights(snapshot, now)[0]!.periodKey).toBe("2026-12-19");
  });
  test("nearby shelters share a cache key, distant ones do not", () => {
    expect(forecastCacheKey(28.6139, 77.209)).toBe(forecastCacheKey(28.6141, 77.2088));
    expect(forecastCacheKey(28.61, 77.2)).not.toBe(forecastCacheKey(19.07, 72.87));
  });
  test("freshness", () => {
    const at = "2026-12-19T06:00:00.000Z";
    expect(forecastFreshness(at, Date.parse(at) + 30 * 60_000).freshness).toBe("FRESH");
    expect(forecastFreshness(at, Date.parse(at) + 5 * 3_600_000).freshness).toBe("STALE");
    expect(forecastFreshness(at, Date.parse(at) + 13 * 3_600_000).freshness).toBe("EXPIRED");
  });
  test("Open-Meteo bodies are validated", () => {
    expect(() => parseOpenMeteoForecast({ hourly: {} }, "x")).toThrow();
    const ok = parseOpenMeteoForecast(
      {
        latitude: 28.6,
        longitude: 77.2,
        timezone: "Asia/Kolkata",
        utc_offset_seconds: IST,
        hourly: { time: ["2026-12-19T00:00", "2026-12-19T01:00"], temperature_2m: [9.1, null] },
      },
      "2026-12-19T00:00:00Z",
    );
    expect(ok.temperatureC).toEqual([9.1, null]);
    expect(ok.snowfallCm).toEqual([null, null]);
  });
});

describe("scheduled engine runs", () => {
  const retrievedAt = "2026-12-19T06:00:00.000Z";
  const now = Date.parse(retrievedAt) + 10 * 60_000;
  const snapshot = makeSnapshot("2026-12-19", temps72(6), { retrievedAt });
  const base = {
    shelterId: "pinecrest",
    occupancy: 54,
    existing: { BLANKET: 40, JACKET: 10 },
    inbound: { BLANKET: 0, JACKET: 0 },
    snapshot,
    previous: null,
    nowMs: now,
  };

  test("creates a pending suggestion", () => {
    const r = runShelterEngine(base);
    if (r.kind !== "created") throw new Error(r.kind);
    expect(r.record.items.BLANKET).toMatchObject({ required: 108, existing: 40, suggested: 68, approved: null });
    expect(r.record.items.JACKET.suggested).toBe(44);
    expect(r.record.items.BLANKET.status).toBe("PENDING_REVIEW");
    expect(r.record.calculationVersion).toContain(DEFAULT_DEMAND_POLICY.version);
    expect(r.record.forecast.retrievedAt).toBe(retrievedAt);
  });

  test("repeated hourly processing with the same inputs changes nothing", () => {
    const first = runShelterEngine(base);
    if (first.kind !== "created") throw new Error(first.kind);
    const second = runShelterEngine({ ...base, previous: first.record, nowMs: now + 3_600_000 });
    expect(second.kind).toBe("unchanged");
    if (second.kind === "unchanged") expect(second.record.revision).toBe(first.record.revision);
  });

  test("an occupancy update recalculates but keeps the shelter's approval", () => {
    const first = runShelterEngine(base);
    if (first.kind !== "created") throw new Error(first.kind);
    const approved = decideNeed(first.record, "BLANKET", { kind: "edit", quantity: 50 }, "user-1", "t1");
    const rerun = runShelterEngine({ ...base, occupancy: 60, previous: approved });
    if (rerun.kind !== "updated") throw new Error(rerun.kind);
    expect(rerun.record.items.BLANKET.suggested).toBe(80);
    expect(rerun.record.items.BLANKET.approved).toBe(50);
    expect(rerun.record.items.BLANKET.status).toBe("EDITED");
    expect(suggestionChangedSinceDecision(rerun.record.items.BLANKET)).toBe(true);
    expect(rerun.record.history.find((h) => h.item === "BLANKET")).toMatchObject({
      action: "SUGGESTION_UPDATED",
      from: 68,
      to: 80,
    });
  });

  test("manual edits, accepts and rejects are recorded with the actor", () => {
    const first = runShelterEngine(base);
    if (first.kind !== "created") throw new Error(first.kind);
    let rec = decideNeed(first.record, "BLANKET", { kind: "accept" }, "liaison-7", "t1");
    expect(rec.items.BLANKET.approved).toBe(68);
    rec = decideNeed(rec, "JACKET", { kind: "reject", note: "Jackets arrived from a church drive" }, "liaison-7", "t2");
    expect(rec.items.JACKET.approved).toBe(0);
    expect(outstandingForItem(rec.items.JACKET)).toEqual({ approved: 0, pending: 0 });
    expect(rec.history.slice(0, 2).map((h) => h.action)).toEqual(["REJECTED", "ACCEPTED"]);
    expect(rec.history[0]!.actor).toBe("liaison-7");
    expect(() => decideNeed(rec, "BLANKET", { kind: "edit", quantity: -1 }, "x", "t")).toThrow();
    expect(() => decideNeed(rec, "BLANKET", { kind: "edit", quantity: 2.5 }, "x", "t")).toThrow();
  });

  test("missing forecast and expired forecast never create suggestions", () => {
    expect(runShelterEngine({ ...base, snapshot: null }).kind).toBe("skipped");
    const expired = runShelterEngine({ ...base, nowMs: Date.parse(retrievedAt) + 13 * 3_600_000 });
    expect(expired).toMatchObject({ kind: "skipped", reason: "FORECAST_EXPIRED" });
  });

  test("a stale forecast still computes but is labelled stale", () => {
    const r = runShelterEngine({ ...base, nowMs: Date.parse(retrievedAt) + 4 * 3_600_000 });
    if (r.kind !== "created") throw new Error(r.kind);
    expect(r.record.forecast.freshness).toBe("STALE");
  });

  test("multiple shelters at different coordinates are evaluated independently", () => {
    const warm = makeSnapshot("2026-12-19", temps72(18), { lat: 19.07, lng: 72.87, retrievedAt });
    const a = runShelterEngine(base);
    const b = runShelterEngine({ ...base, shelterId: "coastal", snapshot: warm });
    if (a.kind !== "created" || b.kind !== "created") throw new Error("expected records");
    expect(a.record.band).toBe("severe");
    expect(b.record.band).toBe("mild");
    expect(b.record.items.BLANKET.suggested).toBe(14);
  });
});
