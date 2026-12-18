import { create } from "zustand";
import {
  INITIAL_DELIVERIES,
  INITIAL_DONATION_CENTRES,
  INITIAL_EVENTS,
  INITIAL_SHELTERS,
  INITIAL_VOLUNTEERS,
} from "@/data/initial-village";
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

/**
 * Camera requests are modelled as commands with a nonce so that re-issuing the
 * same preset (or focusing the same entity twice) still moves the camera after
 * the user has orbited away.
 */
export type CameraCommand =
  | { kind: "preset"; preset: CameraPreset; nonce: number }
  | { kind: "focus"; target: Coordinates3D; nonce: number };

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
  isHudOpen: boolean;

  selectEntity: (entity: SelectedEntity) => void;
  setHoveredEntity: (entity: SelectedEntity) => void;
  clearHoveredEntity: (kind: EntityKind, id: string) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusEntity: (entity: NonNullable<SelectedEntity>) => void;
  setSnowIntensity: (intensity: SnowIntensity) => void;
  setHudOpen: (open: boolean) => void;
}

/** Ground-level anchor used to frame an entity with the camera. */
export function getEntityAnchor(
  state: Pick<VillageState, "centres" | "shelters" | "volunteers" | "deliveries">,
  entity: NonNullable<SelectedEntity>
): Coordinates3D | null {
  switch (entity.kind) {
    case "centre":
      return state.centres.find((c) => c.id === entity.id)?.coordinates ?? null;
    case "shelter":
      return state.shelters.find((s) => s.id === entity.id)?.coordinates ?? null;
    case "volunteer":
      return state.volunteers.find((v) => v.id === entity.id)?.coordinates ?? null;
    case "delivery": {
      const d = state.deliveries.find((del) => del.id === entity.id);
      if (!d || d.waypoints.length === 0) return null;
      // Frame the whole route rather than a single moving point.
      const sum = d.waypoints.reduce(
        (acc, w) => [acc[0] + w[0], 0, acc[2] + w[2]] as Coordinates3D,
        [0, 0, 0] as Coordinates3D
      );
      return [sum[0] / d.waypoints.length, 0, sum[2] / d.waypoints.length];
    }
  }
}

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
  snowIntensity: "subtle",
  isHudOpen: true,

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
      state.hoveredEntity?.kind === kind && state.hoveredEntity.id === id
        ? { hoveredEntity: null }
        : state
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
  setHudOpen: (open) => set({ isHudOpen: open }),
}));
