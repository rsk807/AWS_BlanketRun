import type { PeopleWorld } from "./people";
import type { TrafficWorld } from "./traffic";

/**
 * Live simulation state shared between the simulation runner (which steps it
 * once per animation frame, on every page) and the 3D scene, labels and camera
 * (which read it). Kept outside React so per-frame updates never trigger
 * re-renders. It survives route changes, so returning to the map resumes the
 * same run instead of replaying deliveries that already updated sample stock.
 */
export const trafficRegistry: {
  world: TrafficWorld | null;
  people: PeopleWorld | null;
  /** Simulation reset counter the worlds were built for. */
  nonce: number;
  /** Simulated seconds elapsed in this run. */
  clock: number;
} = { world: null, people: null, nonce: -1, clock: 0 };

export function findVehicle(id: string) {
  return trafficRegistry.world?.vehicles.find((v) => v.id === id);
}

export function findPerson(id: string) {
  return trafficRegistry.people?.people.find((p) => p.id === id);
}
