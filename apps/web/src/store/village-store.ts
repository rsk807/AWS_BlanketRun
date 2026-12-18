import { create } from "zustand";

import {
  INITIAL_DELIVERIES,
  INITIAL_DONATION_CENTRES,
  INITIAL_EVENTS,
  INITIAL_SHELTERS,
  INITIAL_VOLUNTEERS,
} from "@/data/initial-village";
import { findVehicle } from "@/simulation/registry";

import type { SimEvent, SimPhase } from "@/simulation/traffic";
import type {
  ActivityEvent,
  CameraPreset,
  Coordinates3D,
  Delivery,
  DonationCentre,
  EntityKind,
  SelectedEntity,
  Shelter,
  Volunteer,
} from "@/types/domain";

export type SnowIntensity = "off" | "subtle" | "steady";
export type TimeOfDay = "day" | "dusk" | "night";

/**
 * Camera requests are modelled as commands with a nonce so that re-issuing the
 * same preset (or focusing the same entity twice) still moves the camera after
 * the user has orbited away.
 */
export type CameraCommand =
  | { kind: "preset"; preset: CameraPreset; nonce: number }
  | { kind: "focus"; target: Coordinates3D; nonce: number };

export interface SimStatus {
  phase: SimPhase;
  /** 0..1 along the outbound leg. */
  progress: number;
}

interface VillageState {
  centres: DonationCentre[];
  shelters: Shelter[];
  volunteers: Volunteer[];
  deliveries: Delivery[];
  events: ActivityEvent[];
  selectedEntity: SelectedEntity;
  hoveredEntity: SelectedEntity;
  cameraPreset: CameraPreset | null;
  cameraCommand: CameraCommand;
  snowIntensity: SnowIntensity;
  timeOfDay: TimeOfDay;
  isHudOpen: boolean;
  /** True once the 3D village has drawn its first frame (used by the opening reveal). */
  sceneReady: boolean;

  /** Demonstration simulation (sample data only, never backend-confirmed). */
  simNonce: number;
  simPaused: boolean;
  simClock: number;
  simStatus: Record<string, SimStatus>;

  selectEntity: (entity: SelectedEntity) => void;
  setHoveredEntity: (entity: SelectedEntity) => void;
  clearHoveredEntity: (kind: EntityKind, id: string) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusEntity: (entity: NonNullable<SelectedEntity>) => void;
  setSnowIntensity: (intensity: SnowIntensity) => void;
  setTimeOfDay: (time: TimeOfDay) => void;
  setHudOpen: (open: boolean) => void;
  setSceneReady: (ready: boolean) => void;

  setSimPaused: (paused: boolean) => void;
  resetSimulation: () => void;
  reportSimStatus: (clock: number, status: Record<string, SimStatus>) => void;
  applySimEvent: (event: SimEvent, clock: number) => void;
}

/** Ground-level anchor used to frame an entity with the camera. */
export function getEntityAnchor(
  state: Pick<VillageState, "centres" | "shelters" | "volunteers" | "deliveries">,
  entity: NonNullable<SelectedEntity>,
): Coordinates3D | null {
  switch (entity.kind) {
    case "centre":
      return state.centres.find((c) => c.id === entity.id)?.coordinates ?? null;
    case "shelter":
      return state.shelters.find((s) => s.id === entity.id)?.coordinates ?? null;
    case "volunteer":
      return state.volunteers.find((v) => v.id === entity.id)?.coordinates ?? null;
    case "delivery": {
      const vehicle = findVehicle(entity.id);
      if (vehicle) return [vehicle.x, 0, vehicle.z];
      const d = state.deliveries.find((del) => del.id === entity.id);
      return state.centres.find((c) => c.id === d?.centreId)?.coordinates ?? null;
    }
  }
}

/** Simulated wall clock: the scenario starts at 11:15 and runs at 12x. */
export function simTimestamp(clockSeconds: number) {
  const minutes = 11 * 60 + 15 + Math.floor(clockSeconds / 5);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

function initialSimStatus(): Record<string, SimStatus> {
  return Object.fromEntries(INITIAL_DELIVERIES.map((d) => [d.id, { phase: "waiting", progress: 0 }]));
}

let eventCounter = 0;

export const useVillageStore = create<VillageState>((set, get) => ({
  centres: INITIAL_DONATION_CENTRES,
  shelters: INITIAL_SHELTERS,
  volunteers: INITIAL_VOLUNTEERS,
  deliveries: INITIAL_DELIVERIES,
  events: INITIAL_EVENTS,
  selectedEntity: { kind: "shelter", id: "shelter-pinecrest" },
  hoveredEntity: null,
  cameraPreset: "overview",
  cameraCommand: { kind: "preset", preset: "overview", nonce: 0 },
  snowIntensity: "steady",
  timeOfDay: "dusk",
  isHudOpen: true,
  sceneReady: false,

  simNonce: 0,
  simPaused: false,
  simClock: 0,
  simStatus: initialSimStatus(),

  selectEntity: (entity) =>
    set((state) => ({
      selectedEntity: entity,
      isHudOpen: entity !== null ? true : state.isHudOpen,
    })),
  setHoveredEntity: (entity) => set({ hoveredEntity: entity }),
  // Only clears hover if it still points at the caller, so a late pointer-out
  // from one object cannot wipe the hover state of the object now under the cursor.
  clearHoveredEntity: (kind, id) =>
    set((state) =>
      state.hoveredEntity?.kind === kind && state.hoveredEntity.id === id ? { hoveredEntity: null } : state,
    ),
  setCameraPreset: (preset) =>
    set((state) => ({
      cameraPreset: preset,
      cameraCommand: { kind: "preset", preset, nonce: state.cameraCommand.nonce + 1 },
    })),
  focusEntity: (entity) => {
    const target = getEntityAnchor(get(), entity);
    if (!target) return;
    set((state) => ({
      selectedEntity: entity,
      isHudOpen: true,
      cameraPreset: null,
      cameraCommand: { kind: "focus", target, nonce: state.cameraCommand.nonce + 1 },
    }));
  },
  setSnowIntensity: (intensity) => set({ snowIntensity: intensity }),
  setTimeOfDay: (timeOfDay) => set({ timeOfDay }),
  setHudOpen: (open) => set({ isHudOpen: open }),
  setSceneReady: (sceneReady) => set({ sceneReady }),

  setSimPaused: (paused) => set({ simPaused: paused }),
  resetSimulation: () =>
    set((state) => ({
      centres: INITIAL_DONATION_CENTRES,
      shelters: INITIAL_SHELTERS,
      deliveries: INITIAL_DELIVERIES,
      events: INITIAL_EVENTS,
      simNonce: state.simNonce + 1,
      simClock: 0,
      simPaused: false,
      simStatus: initialSimStatus(),
    })),
  reportSimStatus: (clock, status) => set({ simClock: clock, simStatus: status }),

  applySimEvent: (event, clock) =>
    set((state) => {
      const delivery = state.deliveries.find((d) => d.id === event.id);
      if (!delivery) return state;
      const centre = state.centres.find((c) => c.id === delivery.centreId);
      const shelter = state.shelters.find((s) => s.id === delivery.shelterId);
      const itemLabel = centre?.inventory.find((i) => i.itemType === delivery.itemType)?.label.toLowerCase() ?? "items";
      const timestamp = simTimestamp(clock);
      const logEvent = (type: ActivityEvent["type"], message: string): ActivityEvent => ({
        id: `sim-${++eventCounter}`,
        timestamp,
        type,
        message: `${message} (simulated)`,
      });

      switch (event.type) {
        case "departed":
          return {
            deliveries: state.deliveries.map((d) =>
              d.id === delivery.id ? { ...d, status: "IN_TRANSIT" as const } : d,
            ),
            events: [
              logEvent(
                "DISPATCH",
                `${delivery.vehicleLabel} left ${centre?.name ?? "the depot"} with ${delivery.quantity} ${itemLabel}.`,
              ),
              ...state.events,
            ],
          };
        case "delivered":
          return {
            deliveries: state.deliveries.map((d) =>
              d.id === delivery.id ? { ...d, status: "DELIVERED" as const } : d,
            ),
            // Stock leaves the depot's reserved pool and counts towards the shelter's need.
            centres: state.centres.map((c) =>
              c.id !== delivery.centreId
                ? c
                : {
                    ...c,
                    inventory: c.inventory.map((i) =>
                      i.itemType === delivery.itemType
                        ? { ...i, reservedQty: Math.max(0, i.reservedQty - delivery.quantity) }
                        : i,
                    ),
                  },
            ),
            shelters: state.shelters.map((s) =>
              s.id !== delivery.shelterId
                ? s
                : {
                    ...s,
                    demands: s.demands.map((dem) =>
                      dem.itemType === delivery.itemType
                        ? {
                            ...dem,
                            fulfilledQty: Math.min(dem.requestedQty, dem.fulfilledQty + delivery.quantity),
                          }
                        : dem,
                    ),
                  },
            ),
            events: [
              logEvent(
                "DELIVERY",
                `${delivery.vehicleLabel} delivered ${delivery.quantity} ${itemLabel} to ${shelter?.name ?? "the shelter"}.`,
              ),
              ...state.events,
            ],
          };
        default:
          return state;
      }
    }),
}));
