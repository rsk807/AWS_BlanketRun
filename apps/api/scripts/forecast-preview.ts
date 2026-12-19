/**
 * Runs the real cold-wave engine against live Open-Meteo forecasts for the
 * sample shelters, without AWS. Nothing is written anywhere.
 *
 *   bun run --filter @blanketrun/api forecast:preview
 *
 * Coordinates and counts mirror apps/web/src/data/initial-village.ts. They
 * are sample locations in Delhi chosen for the demo, not real facilities.
 */
import {
  DEFAULT_DEMAND_POLICY,
  detectColdWave,
  forecastFreshness,
  runShelterEngine,
  upcomingNights,
} from "@blanketrun/domain";

import { fetchOpenMeteo } from "../src/forecast/open-meteo";

const SAMPLE_SHELTERS = [
  { id: "shelter-pinecrest", lat: 28.6593, lng: 77.2704, occupancy: 54, existing: { BLANKET: 46, JACKET: 8 } },
  { id: "shelter-cedarvale", lat: 28.5844, lng: 77.2504, occupancy: 41, existing: { BLANKET: 52, JACKET: 30 } },
  { id: "shelter-frostbrook", lat: 28.6056, lng: 77.2019, occupancy: 28, existing: { BLANKET: 30, JACKET: 12 } },
];

const now = Date.now();
const inputs = [];
for (const s of SAMPLE_SHELTERS) {
  const snapshot = await fetchOpenMeteo(s.lat, s.lng, { fetch: (u, i) => fetch(u, i), timeoutMs: 8000 });
  const result = runShelterEngine({
    shelterId: s.id,
    occupancy: s.occupancy,
    existing: s.existing,
    inbound: { BLANKET: 0, JACKET: 0 },
    snapshot,
    previous: null,
    nowMs: now,
  });
  const nights = upcomingNights(snapshot, now);
  inputs.push({
    shelterId: s.id,
    occupancy: s.occupancy,
    existing: s.existing,
    utcOffsetSeconds: snapshot.utcOffsetSeconds,
    nights,
    retrievedAt: snapshot.retrievedAt,
    freshness: forecastFreshness(snapshot.retrievedAt, now).freshness,
  });
  console.log(`\n${s.id}  (${snapshot.timezone}, retrieved ${snapshot.retrievedAt})`);
  console.log(
    `  nights: ${nights.map((n) => `${n.periodKey} min ${n.minTemperatureC ?? "?"}°C (${n.status})`).join(" | ")}`,
  );
  if (result.kind === "skipped") {
    console.log(`  skipped: ${result.reason}`);
  } else {
    const r = result.record;
    console.log(`  tonight ${r.forecast.minTemperatureC}°C → ${r.bandLabel}, urgency ${r.urgency}`);
    for (const item of ["BLANKET", "JACKET"] as const) {
      const i = r.items[item];
      console.log(`  ${item.padEnd(7)} required ${i.required}, existing ${i.existing}, suggested +${i.suggested}`);
    }
  }
}

const campaign = detectColdWave(inputs, { BLANKET: 0, JACKET: 0 }, now, DEFAULT_DEMAND_POLICY);
console.log(
  `\nCold-wave check: ${
    campaign.active
      ? `campaign — ${campaign.expectedMinC}°C on night ${campaign.expectedPeriodKey} (${campaign.hoursAhead} h ahead)`
      : campaign.reason
  }`,
);
