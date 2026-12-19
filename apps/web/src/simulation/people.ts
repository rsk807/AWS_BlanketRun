import type { Vec2 } from "./road-graph";
import type { TrafficWorld, VehicleState } from "./traffic";
/**
 * Deterministic people for the demonstration scenario. Nobody wanders: each
 * person has a role and follows a short script driven by the van phases.
 *
 *  - Drivers walk from their depot to their van, board it (the van does not
 *    leave until they have), ride with it, and walk back to the depot after
 *    it parks.
 *  - Shelter receivers (a volunteer liaison or unnamed staff) wait at their
 *    shelter entrance, walk out to collect a delivery while the van unloads,
 *    and carry it inside.
 *
 * Pure logic, no React or three.js.
 */
import type { Delivery, DonationCentre, Shelter, ShelterStaff, Volunteer } from "@/types/domain";

export const PEOPLE = {
  walkSpeed: 1.05,
  /** Seconds a receiver spends at the van taking the load. */
  collectSeconds: 1.1,
  /** Seconds a driver spends opening the door and getting in or out. */
  boardSeconds: 0.6,
  /**
   * Walk-cycle phase per metre walked. One full cycle is two steps; with the
   * figure's 0.5 m legs swinging ±0.55 rad a step covers about 0.52 m, so the
   * planted foot keeps pace with the ground instead of sliding.
   */
  strideRadPerMetre: (2 * Math.PI) / (2 * 2 * 0.5 * Math.sin(0.55)),
} as const;

export type PersonActivity = {
  state: "idle" | "walking" | "driving" | "collecting";
  label: string;
};

type Leg = { to: Vec2; onArrive: "idle" | "board" | "collect" | "home" };

/** Receivers wait on the entrance steps, clear of vans unloading or turning round at the kerb. */
const ENTRANCE_DEPTH = 2.0;

export interface PersonState {
  id: string;
  kind: "volunteer" | "staff";
  x: number;
  z: number;
  yaw: number;
  visible: boolean;
  walking: boolean;
  /** Accumulated stride phase for the walk cycle. */
  stride: number;
  carrying: boolean;
  activity: PersonActivity;
  /** Where the person rests and which way they face there. */
  home: Vec2;
  homeYaw: number;
  role:
    | { kind: "driver"; vehicleId: string; vehicleLabel: string; depotName: string; shelterName: string }
    | { kind: "receiver"; shelterId: string; shelterName: string }
    | { kind: "idle"; placeName: string };
  path: Leg[];
  wait: number;
  /** Receiver: van currently being served, so each delivery is collected once. */
  serving: string | null;
  /** Driver: climbing into this van; it may leave once they are inside. */
  boardingVan: string | null;
}

export interface PeopleWorld {
  people: PersonState[];
}

const rotate = (lx: number, lz: number, yaw: number): Vec2 => [
  lx * Math.cos(yaw) + lz * Math.sin(yaw),
  -lx * Math.sin(yaw) + lz * Math.cos(yaw),
];

/** A spot just outside a building's entrance (its local +Z side). */
function entranceSpot(coords: [number, number, number], rotationY: number, depth: number): Vec2 {
  const [dx, dz] = rotate(0, depth, rotationY);
  return [coords[0] + dx, coords[2] + dz];
}

/** Door position beside a van, on whichever side faces `from`. */
function vanDoor(v: Pick<VehicleState, "x" | "z" | "yaw">, from: Vec2): Vec2 {
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  const sides: Vec2[] = [
    [v.x + fz * 0.85 + fx * 0.35, v.z - fx * 0.85 + fz * 0.35],
    [v.x - fz * 0.85 + fx * 0.35, v.z + fx * 0.85 + fz * 0.35],
  ];
  const d = (p: Vec2) => Math.hypot(p[0] - from[0], p[1] - from[1]);
  return d(sides[0]) <= d(sides[1]) ? sides[0] : sides[1];
}

/** Spot behind a van's rear doors. */
function vanRear(v: Pick<VehicleState, "x" | "z" | "yaw">): Vec2 {
  return [v.x - Math.sin(v.yaw) * 1.45, v.z - Math.cos(v.yaw) * 1.45];
}

/**
 * Walking route from `from` to the van's rear doors that stays outside the van
 * body: along the near side of the van (the side facing `from`), round the
 * rear corner, then to the doors. Corners are only added when the direct line
 * would cut through the van.
 */
function routeToRear(v: Pick<VehicleState, "x" | "z" | "yaw">, from: Vec2): Vec2[] {
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  // Van-local coordinates of the start: along (forward) and across (right).
  const dx = from[0] - v.x;
  const dz = from[1] - v.z;
  const along = dx * fx + dz * fz;
  const across = dx * fz - dz * fx;
  const side = across >= 0 ? 1 : -1;
  const at = (a: number, c: number): Vec2 => [v.x + fx * a + fz * c, v.z + fz * a - fx * c];
  const clear = 0.46 + 0.32; // half van width plus a shoulder's room
  const route: Vec2[] = [];
  if (Math.abs(across) < clear || along > -1.2) {
    // Step out to the near side first if starting level with the van.
    if (along > -1.2) route.push(at(Math.min(along, 1.2), side * Math.max(clear, Math.abs(across))));
    route.push(at(-1.45, side * clear));
  }
  route.push(vanRear(v));
  return route;
}

export function createPeople(
  traffic: TrafficWorld,
  volunteers: Volunteer[],
  staff: ShelterStaff[],
  deliveries: Delivery[],
  centres: DonationCentre[],
  shelters: Shelter[],
): PeopleWorld {
  const people: PersonState[] = [];
  const base = (id: string, kind: PersonState["kind"], home: Vec2, homeYaw: number) => ({
    id,
    kind,
    x: home[0],
    z: home[1],
    yaw: homeYaw,
    visible: true,
    walking: false,
    stride: 0,
    carrying: false,
    home,
    homeYaw,
    path: [] as Leg[],
    wait: 0,
    serving: null,
    boardingVan: null,
  });

  for (const vol of volunteers) {
    const run = deliveries.find((d) => d.volunteerId === vol.id);
    const vehicle = run && traffic.vehicles.find((v) => v.id === run.id);
    const stationed = shelters.find((s) => s.id === vol.stationedAtShelterId);
    if (run && vehicle) {
      const depot = centres.find((c) => c.id === run.centreId);
      const shelter = shelters.find((s) => s.id === run.shelterId);
      const home: Vec2 = [vol.coordinates[0], vol.coordinates[2]];
      people.push({
        ...base(vol.id, "volunteer", home, vol.rotationY ?? 0),
        role: {
          kind: "driver",
          vehicleId: vehicle.id,
          vehicleLabel: run.vehicleLabel,
          depotName: depot?.name ?? "the depot",
          shelterName: shelter?.name ?? "the shelter",
        },
        activity: { state: "idle", label: `Loading at ${depot?.name ?? "the depot"}` },
      });
      // The van waits for its driver.
      vehicle.ready = false;
    } else if (stationed) {
      const spot = entranceSpot(stationed.coordinates, stationed.rotationY ?? 0, ENTRANCE_DEPTH);
      people.push({
        ...base(vol.id, "volunteer", spot, stationed.rotationY ?? 0),
        role: { kind: "receiver", shelterId: stationed.id, shelterName: stationed.name },
        activity: { state: "idle", label: `At the ${stationed.name} entrance` },
      });
    } else {
      const home: Vec2 = [vol.coordinates[0], vol.coordinates[2]];
      people.push({
        ...base(vol.id, "volunteer", home, vol.rotationY ?? 0),
        role: { kind: "idle", placeName: "the village" },
        activity: { state: "idle", label: "Standing by" },
      });
    }
  }

  for (const member of staff) {
    const shelter = shelters.find((s) => s.id === member.shelterId);
    if (!shelter) continue;
    const spot = entranceSpot(shelter.coordinates, shelter.rotationY ?? 0, ENTRANCE_DEPTH);
    people.push({
      ...base(member.id, "staff", spot, shelter.rotationY ?? 0),
      role: { kind: "receiver", shelterId: shelter.id, shelterName: shelter.name },
      activity: { state: "idle", label: `At the ${shelter.name} entrance` },
    });
  }

  return { people };
}

function walkTime(from: Vec2, to: Vec2) {
  return Math.hypot(to[0] - from[0], to[1] - from[1]) / PEOPLE.walkSpeed;
}

/**
 * Advances everyone by `dt` at simulation time `time`. Must run after the
 * traffic step for the same tick so people react to current van phases.
 */
export function stepPeople(world: PeopleWorld, traffic: TrafficWorld, dt: number, time: number) {
  for (const p of world.people) {
    const role = p.role;

    if (role.kind === "driver") {
      const v = traffic.vehicles.find((veh) => veh.id === role.vehicleId);
      if (!v) continue;

      if (v.phase === "waiting" && !v.ready && p.path.length === 0 && p.wait <= 0 && p.visible) {
        // Leave early enough to board just before the scheduled departure.
        const door = vanDoor(v, [p.x, p.z]);
        if (time >= v.departAt - walkTime([p.x, p.z], door) - PEOPLE.boardSeconds - 0.4) {
          p.path = [{ to: door, onArrive: "board" }];
          p.activity = { state: "walking", label: `Walking to ${role.vehicleLabel}` };
        }
      }
      if (v.phase === "outbound" || v.phase === "unloading" || v.phase === "returning") {
        p.visible = false;
        p.x = v.x;
        p.z = v.z;
        p.activity = {
          state: "driving",
          label:
            v.phase === "outbound"
              ? `Driving ${role.vehicleLabel} to ${role.shelterName}`
              : v.phase === "unloading"
                ? `Unloading at ${role.shelterName}`
                : `Driving back to ${role.depotName}`,
        };
      }
      if (v.phase === "parked" && !p.visible) {
        // Step out of the van and walk back.
        const door = vanDoor(v, p.home);
        p.x = door[0];
        p.z = door[1];
        p.visible = true;
        p.wait = PEOPLE.boardSeconds;
        p.path = [{ to: p.home, onArrive: "home" }];
        p.activity = { state: "walking", label: `Walking back into ${role.depotName}` };
      }
    }

    if (role.kind === "receiver" && p.path.length === 0 && p.wait <= 0 && !p.serving) {
      const v = traffic.vehicles.find(
        (veh) => veh.phase === "unloading" && veh.shelterId === role.shelterId && !veh.served,
      );
      if (v) {
        v.served = true;
        p.serving = v.id;
        const there = routeToRear(v, [p.x, p.z]);
        const back = there.slice(0, -1).toReversed();
        p.path = [
          ...there.map((to, i): Leg => ({ to, onArrive: i === there.length - 1 ? "collect" : "idle" })),
          ...back.map((to): Leg => ({ to, onArrive: "idle" })),
          { to: p.home, onArrive: "home" },
        ];
        p.activity = { state: "walking", label: "Meeting the delivery van" };
      }
    }

    advance(p, dt, traffic);
  }
}

function advance(p: PersonState, dt: number, traffic: TrafficWorld) {
  if (p.wait > 0) {
    p.wait -= dt;
    p.walking = false;
    if (p.wait <= 0 && p.boardingVan) {
      // Inside and door shut: only now may the van pull away.
      const v = traffic.vehicles.find((veh) => veh.id === p.boardingVan);
      if (v) v.ready = true;
      p.visible = false;
      p.boardingVan = null;
    }
    return;
  }
  const leg = p.path[0];
  if (!leg) {
    p.walking = false;
    turnTowards(p, p.homeYaw, dt);
    return;
  }
  const dx = leg.to[0] - p.x;
  const dz = leg.to[1] - p.z;
  const dist = Math.hypot(dx, dz);
  const step = PEOPLE.walkSpeed * dt;
  p.walking = true;
  turnTowards(p, Math.atan2(dx, dz), dt, 9);
  if (dist > step) {
    p.x += (dx / dist) * step;
    p.z += (dz / dist) * step;
    p.stride += step * PEOPLE.strideRadPerMetre;
    return;
  }

  p.x = leg.to[0];
  p.z = leg.to[1];
  p.path.shift();
  // Passing a corner on the way is not a stop: keep the gait going.
  p.walking = leg.onArrive === "idle" && p.path.length > 0;
  switch (leg.onArrive) {
    case "board": {
      const role = p.role;
      if (role.kind !== "driver") break;
      p.boardingVan = role.vehicleId;
      p.wait = PEOPLE.boardSeconds;
      p.activity = { state: "walking", label: `Boarding ${role.vehicleLabel}` };
      break;
    }
    case "collect":
      p.wait = PEOPLE.collectSeconds;
      p.carrying = true;
      p.activity = { state: "collecting", label: "Collecting the delivery" };
      break;
    case "home":
      p.carrying = false;
      p.serving = null;
      p.activity = {
        state: "idle",
        label:
          p.role.kind === "driver"
            ? `Back at ${p.role.depotName}`
            : p.role.kind === "receiver"
              ? `At the ${p.role.shelterName} entrance`
              : "Standing by",
      };
      break;
    default:
      break;
  }
}

function turnTowards(p: PersonState, target: number, dt: number, rate = 4) {
  let diff = target - p.yaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  p.yaw += diff * Math.min(1, dt * rate);
}
