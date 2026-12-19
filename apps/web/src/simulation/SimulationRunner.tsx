import { useEffect } from "react";

import { SHELTER_STAFF } from "@/data/initial-village";
import { useVillageStore, type SimStatus } from "@/store/village-store";

import { createPeople, stepPeople, type PersonActivity } from "./people";
import { trafficRegistry } from "./registry";
import { createTraffic, deliveryProgress, stepTraffic } from "./traffic";

const STATUS_INTERVAL = 0.25; // seconds between UI status updates
const MAX_STEP = 1 / 30; // sub-step long frames so the simulation stays stable
const MAX_FRAME = 0.25; // a backgrounded tab resumes instead of fast-forwarding

/**
 * Runs the demonstration scenario on one requestAnimationFrame loop at the
 * app root, so the village, Operations and Volunteers all see the same live
 * state. Traffic steps first, then people, in a fixed order: deterministic.
 */
export function SimulationRunner() {
  const simNonce = useVillageStore((s) => s.simNonce);

  // Build the scenario once per reset; remounts reuse the running one.
  useEffect(() => {
    if (trafficRegistry.world && trafficRegistry.nonce === simNonce) return;
    const { deliveries, centres, shelters, volunteers, dataMode } = useVillageStore.getState();
    // The demonstration only runs on sample data: API data never gets simulated activity.
    if (dataMode === "live") {
      trafficRegistry.world = null;
      trafficRegistry.people = null;
      trafficRegistry.nonce = simNonce;
      return;
    }
    const world = createTraffic(deliveries, centres, shelters);
    trafficRegistry.world = world;
    trafficRegistry.people = createPeople(world, volunteers, SHELTER_STAFF, deliveries, centres, shelters);
    trafficRegistry.nonce = simNonce;
    trafficRegistry.clock = 0;
    if (import.meta.env.DEV) {
      // Development-only hook for automated QA of routes, spacing and people.
      Object.assign(window, { __blanketRun: { traffic: trafficRegistry, store: useVillageStore } });
    }
  }, [simNonce]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let sinceReport = STATUS_INTERVAL;

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const delta = Math.min((now - last) / 1000, MAX_FRAME);
      last = now;
      const store = useVillageStore.getState();
      const world = trafficRegistry.world;
      const people = trafficRegistry.people;
      if (store.simPaused || !world || !people) return;

      let remaining = delta;
      while (remaining > 0) {
        const dt = Math.min(MAX_STEP, remaining);
        remaining -= dt;
        trafficRegistry.clock += dt;
        const events = stepTraffic(world, dt, trafficRegistry.clock);
        stepPeople(people, world, dt, trafficRegistry.clock);
        for (const event of events) store.applySimEvent(event);
        if (events.length > 0) sinceReport = STATUS_INTERVAL; // report promptly
      }

      sinceReport += delta;
      if (sinceReport >= STATUS_INTERVAL) {
        sinceReport = 0;
        const status: Record<string, SimStatus> = {};
        for (const v of world.vehicles) {
          status[v.id] = { phase: v.phase, progress: Math.round(deliveryProgress(v) * 100) / 100 };
        }
        const activity: Record<string, PersonActivity> = {};
        for (const p of people.people) activity[p.id] = p.activity;
        store.reportSimStatus(status, activity);
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  return null;
}
