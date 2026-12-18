import { create } from "zustand";

import {
  INITIAL_DELIVERIES,
  INITIAL_DONATION_CENTRES,
  INITIAL_EVENTS,
  INITIAL_SHELTERS,
  INITIAL_VOLUNTEERS,
} from "@/data/initial-village";
import { findPerson, findVehicle } from "@/simulation/registry";

import type { PersonActivity } from "@/simulation/people";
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
/** "auto" follows the visitor's local time; the others are manual overrides. */
export type LightingMode = "auto" | "day" | "sunset" | "night";

/**
 * Camera requests are commands with a nonce, so re-issuing the same preset (or
 * focusing the same entity twice) still moves the camera after the user has
 * orbited away. "follow" keeps a moving van centred until something else is chosen.
 */
export type CameraCommand =
  | { kind: "preset"; preset: CameraPreset; nonce: number }
  | { kind: "focus"; target: Coordinates3D; nonce: number; facing?: number }
  | { kind: "follow"; vehicleId: string; nonce: number };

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
  lightingMode: LightingMode;
  isHudOpen: boolean;
  /** True once the 3D village has drawn its first frame (used by the opening reveal). */
  sceneReady: boolean;

  /** Demonstration simulation (sample data only, never backend-confirmed). */
  simNonce: number;
  simPaused: boolean;
  simStatus: Record<string, SimStatus>;
  /** What each person in the village is doing, for the HUD and Volunteers page. */
  peopleStatus: Record<string, PersonActivity>;

  /** Selects an entity and, unless told otherwise, brings it into view. */
  selectEntity: (entity: SelectedEntity, options?: { focus?: boolean }) => void;
  setHoveredEntity: (entity: SelectedEntity) => void;
  clearHoveredEntity: (kind: EntityKind, id: string) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusEntity: (entity: NonNullable<SelectedEntity>) => void;
  /** Clears the selection and returns to the village overview. */
  returnToOverview: () => void;
  setSnowIntensity: (intensity: SnowIntensity) => void;
  setLightingMode: (mode: LightingMode) => void;
  setHudOpen: (open: boolean) => void;
  setSceneReady: (ready: boolean) => void;

  setSimPaused: (paused: boolean) => void;
  resetSimulation: () => void;
  reportSimStatus: (status: Record<string, SimStatus>, people: Record<string, PersonActivity>) => void;
  applySimEvent: (event: SimEvent) => void;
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
    case "volunteer": {
      const person = findPerson(entity.id);
      if (person) return [person.x, 0, person.z];
      return state.volunteers.find((v) => v.id === entity.id)?.coordinates ?? null;
    }
    case "delivery": {
      const vehicle = findVehicle(entity.id);
      if (vehicle) return [vehicle.x, 0, vehicle.z];
      const d = state.deliveries.find((del) => del.id === entity.id);
      return state.centres.find((c) => c.id === d?.centreId)?.coordinates ?? null;
    }
  }
}

function initialSimStatus(): Record<string, SimStatus> {
  return Object.fromEntries(INITIAL_DELIVERIES.map((d) => [d.id, { phase: "waiting", progress: 0 }]));
}

let eventCounter = 0;

/** Camera command that brings an entity into view (vans are followed). */
function viewCommandFor(
  state: Pick<VillageState, "centres" | "shelters" | "volunteers" | "deliveries" | "cameraCommand">,
  entity: NonNullable<SelectedEntity>,
): CameraCommand | null {
  const nonce = state.cameraCommand.nonce + 1;
  if (entity.kind === "delivery") return { kind: "follow", vehicleId: entity.id, nonce };
  const target = getEntityAnchor(state, entity);
  if (!target) return null;
  // Buildings are framed from the front, where their entrance, kerb and signs are.
  const facing =
    entity.kind === "shelter"
      ? state.shelters.find((s) => s.id === entity.id)?.rotationY
      : entity.kind === "centre"
        ? state.centres.find((c) => c.id === entity.id)?.rotationY
        : undefined;
  return { kind: "focus", target, nonce, facing };
}

export const useVillageStore = create<VillageState>((set, get) => ({
  centres: INITIAL_DONATION_CENTRES,
  shelters: INITIAL_SHELTERS,
  volunteers: INITIAL_VOLUNTEERS,
  deliveries: INITIAL_DELIVERIES,
  events: INITIAL_EVENTS,
  selectedEntity: null,
  hoveredEntity: null,
  cameraPreset: "overview",
  cameraCommand: { kind: "preset", preset: "overview", nonce: 0 },
  snowIntensity: "steady",
  lightingMode: "auto",
  isHudOpen: true,
  sceneReady: false,

  simNonce: 0,
  simPaused: false,
  simStatus: initialSimStatus(),
  peopleStatus: {},

  selectEntity: (entity, options) =>
    set((state) => {
      if (entity === null) return { selectedEntity: null };
      const command = options?.focus === false ? null : viewCommandFor(state, entity);
      return {
        selectedEntity: entity,
        isHudOpen: true,
        ...(command ? { cameraCommand: command, cameraPreset: null } : {}),
      };
    }),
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
    const command = viewCommandFor(get(), entity);
    if (!command) return;
    set({ selectedEntity: entity, isHudOpen: true, cameraPreset: null, cameraCommand: command });
  },
  returnToOverview: () =>
    set((state) => ({
      selectedEntity: null,
      cameraPreset: "overview",
      cameraCommand: { kind: "preset", preset: "overview", nonce: state.cameraCommand.nonce + 1 },
    })),
  setSnowIntensity: (intensity) => set({ snowIntensity: intensity }),
  setLightingMode: (lightingMode) => set({ lightingMode }),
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
      simPaused: false,
      simStatus: initialSimStatus(),
      peopleStatus: {},
    })),
  // Only publish real changes, so the HUD and pages don't re-render 4x a second for nothing.
  reportSimStatus: (simStatus, peopleStatus) =>
    set((state) =>
      JSON.stringify(state.simStatus) === JSON.stringify(simStatus) &&
      JSON.stringify(state.peopleStatus) === JSON.stringify(peopleStatus)
        ? state
        : { simStatus, peopleStatus },
    ),

  applySimEvent: (event) =>
    set((state) => {
      const delivery = state.deliveries.find((d) => d.id === event.id);
      if (!delivery) return state;
      const centre = state.centres.find((c) => c.id === delivery.centreId);
      const shelter = state.shelters.find((s) => s.id === delivery.shelterId);
      const itemLabel = centre?.inventory.find((i) => i.itemType === delivery.itemType)?.label.toLowerCase() ?? "items";
      // Simulated events are stamped with the visitor's real local time.
      const logEvent = (type: ActivityEvent["type"], message: string): ActivityEvent => ({
        id: `sim-${++eventCounter}`,
        at: Date.now(),
        type,
        message: `${message} (simulated)`,
        simulated: true,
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
