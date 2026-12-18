import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";

import { trafficRegistry } from "@/simulation/registry";
import { createTraffic, deliveryProgress, stepTraffic } from "@/simulation/traffic";
import { useVillageStore, type SimStatus } from "@/store/village-store";

const STATUS_INTERVAL = 0.25; // seconds between HUD progress updates
const MAX_STEP = 1 / 30; // sub-step long frames so the simulation stays stable

/**
 * Runs the demonstration delivery scenario. One fixed-order update per frame
 * keeps the simulation deterministic; van meshes only read the results.
 */
export function TrafficController() {
  const simNonce = useVillageStore((s) => s.simNonce);
  const sinceReport = useRef(0);

  // Build the scenario once per reset. Remounting the village view reuses the
  // existing run so completed deliveries are never applied twice.
  useLayoutEffect(() => {
    if (trafficRegistry.world && trafficRegistry.nonce === simNonce) return;
    const { deliveries, centres, shelters } = useVillageStore.getState();
    trafficRegistry.world = createTraffic(deliveries, centres, shelters);
    trafficRegistry.nonce = simNonce;
    trafficRegistry.clock = 0;
    sinceReport.current = 0;
    if (import.meta.env.DEV) {
      // Development-only hook for automated QA of vehicle routes and spacing.
      Object.assign(window, { __blanketRun: { traffic: trafficRegistry, store: useVillageStore } });
    }
  }, [simNonce]);

  // Negative priority: runs before the van meshes read their poses, without
  // taking over rendering (only positive priorities do that in R3F).
  useFrame((_, delta) => {
    const store = useVillageStore.getState();
    const world = trafficRegistry.world;
    if (store.simPaused || !world) return;

    let remaining = Math.min(delta, 0.25);
    while (remaining > 0) {
      const dt = Math.min(MAX_STEP, remaining);
      remaining -= dt;
      trafficRegistry.clock += dt;
      const events = stepTraffic(world, dt, trafficRegistry.clock);
      for (const event of events) store.applySimEvent(event, trafficRegistry.clock);
      if (events.length > 0) sinceReport.current = STATUS_INTERVAL; // report promptly
    }

    sinceReport.current += delta;
    if (sinceReport.current >= STATUS_INTERVAL) {
      sinceReport.current = 0;
      const status: Record<string, SimStatus> = {};
      for (const v of world.vehicles) {
        status[v.id] = { phase: v.phase, progress: Math.round(deliveryProgress(v) * 100) / 100 };
      }
      store.reportSimStatus(trafficRegistry.clock, status);
    }
  }, -1);

  return null;
}
