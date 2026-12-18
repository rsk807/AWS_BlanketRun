import type { TrafficWorld } from "./traffic";

/**
 * Live traffic state shared between the traffic controller (which steps it
 * once per frame) and the van meshes, labels and camera (which read it).
 *
 * Kept outside React so per-frame updates never trigger re-renders, and so the
 * scenario survives the village view unmounting: returning to the map resumes
 * the same run instead of replaying deliveries that already updated the
 * (sample) inventory.
 */
export const trafficRegistry: {
  world: TrafficWorld | null;
  /** Simulation reset counter the world was built for. */
  nonce: number;
  /** Simulated seconds elapsed in this run. */
  clock: number;
} = { world: null, nonce: -1, clock: 0 };

export function findVehicle(id: string) {
  return trafficRegistry.world?.vehicles.find((v) => v.id === id);
}
