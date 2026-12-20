import {
  INVENTORY_ITEM_FOR_SUPPLY,
  isValidLatLng,
  planDemandChange,
  haversineKm,
  supplyItemFor,
  type ClaimRequest,
  type ClaimResult,
  type ForecastSnapshot,
  type NeedDecision,
  type NeedRecord,
  type Reservation,
  type SupplyItem,
} from "@blanketrun/domain";
import { create } from "zustand";

import {
  INITIAL_DELIVERIES,
  INITIAL_DONATION_CENTRES,
  INITIAL_EVENTS,
  INITIAL_INTAKE,
  INITIAL_SHELTERS,
  INITIAL_VOLUNTEERS,
  SAMPLE_HANDOVER_PINS,
  SAMPLE_PRIOR_DECISIONS,
  VEHICLES,
} from "@/data/initial-village";
import { SAMPLE_DATA_ALLOWED } from "@/lib/auth-mode";
import { reconcile } from "@/lib/live-entities";
import { forecastService } from "@/services/demand-service";
import { findPerson, findVehicle, trafficRegistry } from "@/simulation/registry";

import {
  ITEM_TYPE_LABEL,
  SUPPLY_LABEL,
  claim as claimOp,
  collectReservation,
  decideNeed as decideNeedOp,
  deliverReservation,
  findLine,
  inboundByShelter,
  nextId,
  outstandingForItem,
  recalculate,
  recordNeedDelivery,
  reduceHold,
  replaceReservation,
  sweep,
  syncDemands,
  writeLine,
  type RouteChange,
  type VolunteerNotice,
} from "./operations";

import type { LiveExtras } from "@/lib/live-world";
import type { PersonActivity } from "@/simulation/people";
import type { SimEvent, SimPhase } from "@/simulation/traffic";
import type {
  ActivityEvent,
  CameraPreset,
  Coordinates3D,
  Delivery,
  DonationCentre,
  EntityKind,
  GarmentSize,
  IntakeBatch,
  SelectedEntity,
  Shelter,
  Vehicle,
  Volunteer,
} from "@/types/domain";

export type LayerId = "centres" | "shelters" | "volunteers" | "deliveries" | "routes";

export type OpsResult = { ok: true; message: string } | { ok: false; message: string };

/**
 * What the village shows. "sample" is the in-browser demonstration dataset and
 * workflow. "live" holds centres and shelters read from the API for a
 * signed-in user; nothing sample-only (deliveries, people, the simulation,
 * in-browser writes) runs alongside it.
 */
export type DataMode = "sample" | "live";

export interface LiveSyncState {
  /** "signed-out": a production build with nobody signed in; nothing is shown. */
  state: "loading" | "ready" | "error" | "signed-out";
  /** Epoch ms of the last successful read. */
  updatedAt: number | null;
  message: string | null;
  /** Records that exist but have no plot left in the village view. */
  unplaced: string[];
  /** Modules whose last read failed; they keep showing the previous values. */
  partial: string[];
  /** Push updates: "live" while subscribed; otherwise the minute poll carries on alone. */
  realtime?: "connecting" | "live" | "offline" | "unavailable";
}

/** In live mode the in-browser workflow is off; changes go through the API, which this build doesn't call yet. */
const LIVE_WRITE: OpsResult = {
  ok: false,
  message: "This change isn't connected to the Blanket Run API yet, so nothing was saved.",
};

/**
 * Camera requests are commands with a nonce, so re-issuing the same preset (or
 * focusing the same entity twice) still moves the camera after the user has
 * orbited away. "follow" keeps a moving van centred until something else is chosen.
 */
export type CameraCommand =
  | { kind: "preset"; preset: CameraPreset; nonce: number }
  | { kind: "focus"; target: Coordinates3D; nonce: number; facing?: number }
  | { kind: "follow"; vehicleId: string; nonce: number }
  /** Dolly towards (factor < 1) or away from (factor > 1) the current look-at point. */
  | { kind: "zoom"; factor: number; nonce: number };

export interface SimStatus {
  phase: SimPhase;
  /** 0..1 along the outbound leg. */
  progress: number;
}

interface VillageState {
  dataMode: DataMode;
  liveSync: LiveSyncState | null;
  centres: DonationCentre[];
  shelters: Shelter[];
  volunteers: Volunteer[];
  /** Vans that can take a run: the sample fleet, or the API's vans in service. */
  vehicles: Vehicle[];
  deliveries: Delivery[];
  events: ActivityEvent[];
  selectedEntity: SelectedEntity;
  hoveredEntity: SelectedEntity;
  cameraPreset: CameraPreset | null;
  cameraCommand: CameraCommand;
  isHudOpen: boolean;
  /** True once the 3D village has drawn its first frame (used by the opening reveal). */
  sceneReady: boolean;

  /** Demonstration simulation (sample data only, never backend-confirmed). */
  simNonce: number;
  simPaused: boolean;
  simStatus: Record<string, SimStatus>;
  /** What each person in the village is doing, for the HUD and Volunteers page. */
  peopleStatus: Record<string, PersonActivity>;

  /* Operations (sample mode: computed in the browser with the shared domain rules). */
  opsStatus: "idle" | "loading" | "ready" | "error";
  forecasts: Record<string, ForecastSnapshot>;
  needs: Record<string, NeedRecord>;
  reservations: Reservation[];
  intake: IntakeBatch[];
  routeChanges: RouteChange[];
  notices: VolunteerNotice[];
  layers: Record<LayerId, boolean>;
  /** Latest message for the polite live region. */
  /** Background events for screen readers (scenario deliveries, expired holds). Actions a person takes report inline instead. */
  announcement: { id: number; text: string } | null;

  /** Selects an entity and, unless told otherwise, brings it into view. */
  selectEntity: (entity: SelectedEntity, options?: { focus?: boolean }) => void;
  setHoveredEntity: (entity: SelectedEntity) => void;
  clearHoveredEntity: (kind: EntityKind, id: string) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusEntity: (entity: NonNullable<SelectedEntity>) => void;
  /** Clears the selection and returns to the village overview. */
  returnToOverview: () => void;
  zoomCamera: (factor: number) => void;
  /** Selects and frames the next or previous centre or shelter. */
  focusAdjacent: (direction: 1 | -1) => void;
  setHudOpen: (open: boolean) => void;
  setSceneReady: (ready: boolean) => void;

  setSimPaused: (paused: boolean) => void;
  resetSimulation: () => void;
  reportSimStatus: (status: Record<string, SimStatus>, people: Record<string, PersonActivity>) => void;
  applySimEvent: (event: SimEvent) => void;

  initOperations: () => Promise<void>;
  recalculateShelter: (shelterId: string) => void;
  decideNeed: (shelterId: string, item: SupplyItem, decision: NeedDecision) => OpsResult;
  updateShelterCounts: (shelterId: string, occupancy: number, stock: { BLANKET: number; JACKET: number }) => OpsResult;
  claimStock: (req: ClaimRequest) => ClaimResult;
  collect: (reservationId: string) => OpsResult;
  deliver: (reservationId: string, pin: string) => OpsResult;
  cancelReservation: (reservationId: string) => OpsResult;
  sweepHolds: () => void;
  processIntake: (batchId: string, accepted: number, size: GarmentSize, reasons: string[]) => OpsResult;
  /** Logs a donation at a centre. It waits for an intake check before any of it becomes available. */
  addDonation: (centreId: string, itemType: IntakeBatch["itemType"], quantity: number, donorRef: string) => OpsResult;
  proposeDemandChange: (shelterId: string, item: SupplyItem, newApproved: number) => RouteChange | null;
  confirmRouteChange: (id: string) => OpsResult;
  dismissRouteChange: (id: string) => void;
  acknowledgeNotice: (id: string) => void;
  toggleLayer: (layer: LayerId) => void;
  announce: (text: string) => void;

  /** Switches to API data: clears every sample entity and stops the demonstration. */
  enterLiveMode: () => void;
  /** Applies one API read. Unchanged entities keep their objects, so only what changed re-renders. */
  applyLiveSnapshot: (snapshot: {
    centres: DonationCentre[];
    shelters: Shelter[];
    unplaced: string[];
    extras?: LiveExtras;
  }) => void;
  /** A failed read keeps what is already shown, marked as stale. */
  setLiveSyncError: (message: string) => void;
  /** Back to the sample dataset (signed out). */
  leaveLiveMode: () => void;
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
let announceCounter = 0;

function opsEvent(type: ActivityEvent["type"], message: string): ActivityEvent {
  return { id: `ops-${++eventCounter}`, at: Date.now(), type, message };
}

const DEFAULT_LAYERS: Record<LayerId, boolean> = {
  centres: true,
  shelters: true,
  volunteers: true,
  deliveries: true,
  routes: true,
};

/** Units of an item, in words: "12 thermal blankets". */
function units(qty: number, itemType: string) {
  const label = ITEM_TYPE_LABEL[itemType as keyof typeof ITEM_TYPE_LABEL] ?? itemType;
  return `${qty} ${label.toLowerCase()}`;
}

/** Reservations the demo scenario starts with (created in the browser, never on the server). */
function initialReservations(now: number): Reservation[] {
  const fromDeliveries: Reservation[] = INITIAL_DELIVERIES.map((d) => ({
    id: `res-${d.id}`,
    requestId: `req-${d.id}`,
    centreId: d.centreId,
    item: d.itemType,
    quantity: d.quantity,
    volunteerId: d.volunteerId,
    shelterId: d.shelterId,
    vehicleId: d.vehicleId,
    status: "COLLECTED",
    heldAt: now - 20 * 60_000,
    expiresAt: now - 5 * 60_000,
    collectedAt: now - 3 * 60_000,
  }));
  // The uncollected coat claim behind Northwind's 6 reserved coats. Its hold
  // runs out two minutes after the page opens.
  const lapsing: Reservation = {
    id: "res-lapsing-coats",
    requestId: "req-lapsing-coats",
    centreId: "centre-northwind",
    item: "WINTER_COAT",
    quantity: 6,
    volunteerId: "vol-maya",
    shelterId: "shelter-pinecrest",
    status: "HELD",
    heldAt: now - 13 * 60_000,
    expiresAt: now + 2 * 60_000,
  };
  return [lapsing, ...fromDeliveries];
}

/** Recalculates the given shelters and re-derives their approved demand rows. */
function withRecalculated(
  state: Pick<VillageState, "shelters" | "needs" | "forecasts" | "reservations">,
  shelterIds: string[] | "all",
  nowMs = Date.now(),
): Pick<VillageState, "shelters" | "needs"> {
  const inbound = inboundByShelter(state.reservations);
  const needs = { ...state.needs };
  const shelters = state.shelters.map((s) => {
    if (shelterIds !== "all" && !shelterIds.includes(s.id)) return s;
    const next = recalculate(s, state.forecasts[s.id], needs[s.id], inbound[s.id], nowMs);
    if (next) needs[s.id] = next;
    return syncDemands(s, next, inbound[s.id]);
  });
  return { shelters, needs };
}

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

/**
 * Whether the sample dataset may be shown. Off in a production build (sign-in
 * on); tests switch it to check the production path.
 */
export const sampleDataPolicy = { allowed: SAMPLE_DATA_ALLOWED };

const SIGNED_OUT: LiveSyncState = { state: "signed-out", updatedAt: null, message: null, unplaced: [], partial: [] };

export const useVillageStore = create<VillageState>((set, get) => ({
  dataMode: sampleDataPolicy.allowed ? "sample" : "live",
  liveSync: sampleDataPolicy.allowed ? null : SIGNED_OUT,
  centres: sampleDataPolicy.allowed ? INITIAL_DONATION_CENTRES : [],
  shelters: sampleDataPolicy.allowed ? INITIAL_SHELTERS : [],
  volunteers: sampleDataPolicy.allowed ? INITIAL_VOLUNTEERS : [],
  vehicles: sampleDataPolicy.allowed ? VEHICLES : [],
  deliveries: sampleDataPolicy.allowed ? INITIAL_DELIVERIES : [],
  events: sampleDataPolicy.allowed ? INITIAL_EVENTS : [],
  selectedEntity: null,
  hoveredEntity: null,
  cameraPreset: "overview",
  cameraCommand: { kind: "preset", preset: "overview", nonce: 0 },
  isHudOpen: true,
  sceneReady: false,

  simNonce: 0,
  simPaused: false,
  simStatus: initialSimStatus(),
  peopleStatus: {},

  opsStatus: "idle",
  forecasts: {},
  needs: {},
  reservations: [],
  intake: sampleDataPolicy.allowed ? INITIAL_INTAKE : [],
  routeChanges: [],
  notices: [],
  layers: DEFAULT_LAYERS,
  announcement: null,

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
  zoomCamera: (factor) =>
    set((state) => ({ cameraCommand: { kind: "zoom", factor, nonce: state.cameraCommand.nonce + 1 } })),
  focusAdjacent: (direction) => {
    const state = get();
    const order: NonNullable<SelectedEntity>[] = [
      ...state.centres.map((c) => ({ kind: "centre" as const, id: c.id })),
      ...state.shelters.map((s) => ({ kind: "shelter" as const, id: s.id })),
    ];
    if (order.length === 0) return;
    const current = order.findIndex((e) => e.kind === state.selectedEntity?.kind && e.id === state.selectedEntity.id);
    const next = order[(current + direction + order.length) % order.length] ?? order[0]!;
    get().focusEntity(next);
  },
  setHudOpen: (open) => set({ isHudOpen: open }),
  setSceneReady: (sceneReady) => set({ sceneReady }),

  setSimPaused: (paused) => set({ simPaused: paused }),
  resetSimulation: () => {
    // The sample scenario only; a production build has nothing to reset to.
    if (!sampleDataPolicy.allowed) return;
    set((state) => ({
      centres: INITIAL_DONATION_CENTRES,
      shelters: INITIAL_SHELTERS,
      deliveries: INITIAL_DELIVERIES,
      events: INITIAL_EVENTS,
      simNonce: state.simNonce + 1,
      simPaused: false,
      simStatus: initialSimStatus(),
      peopleStatus: {},
      intake: INITIAL_INTAKE,
      routeChanges: [],
      notices: [],
      opsStatus: "idle",
    }));
    void get().initOperations();
  },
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
        case "delivered": {
          // The van's reservation may have been reduced by a confirmed
          // mid-route change; only what is still allocated here is handed over.
          const reservation = state.reservations.find((r) => r.id === `res-${delivery.id}`);
          const qty = reservation?.status === "COLLECTED" ? reservation.quantity : 0;
          const now = Date.now();
          const supply = supplyItemFor(delivery.itemType);
          let centres = state.centres;
          let reservations = state.reservations;
          const line = findLine(centres, delivery.centreId, delivery.itemType);
          if (reservation && line && qty > 0) {
            const out = deliverReservation(line, reservation, "sim", "sim", now);
            centres = writeLine(centres, out.line);
            reservations = replaceReservation(reservations, out.reservation);
          }
          const needs = { ...state.needs };
          const shelters = state.shelters.map((s) => {
            if (s.id !== delivery.shelterId || qty === 0) return s;
            if (supply) {
              const need = needs[s.id];
              if (need && need.items[supply].status !== "PENDING_REVIEW") {
                needs[s.id] = recordNeedDelivery(need, supply, qty, "simulation", new Date(now).toISOString());
              }
              return { ...s, stock: { ...s.stock, [supply]: s.stock[supply] + qty } };
            }
            return {
              ...s,
              demands: s.demands.map((dem) =>
                dem.itemType === delivery.itemType
                  ? { ...dem, fulfilledQty: Math.min(dem.requestedQty, dem.fulfilledQty + qty) }
                  : dem,
              ),
            };
          });
          const recalculated = withRecalculated(
            { shelters, needs, forecasts: state.forecasts, reservations },
            [delivery.shelterId],
            now,
          );
          return {
            deliveries: state.deliveries.map((d) =>
              d.id === delivery.id ? { ...d, status: "DELIVERED" as const, quantity: qty } : d,
            ),
            centres,
            reservations,
            ...recalculated,
            announcement: {
              id: ++announceCounter,
              text: `${delivery.vehicleLabel} delivered ${qty} ${itemLabel} to ${shelter?.name ?? "the shelter"}.`,
            },
            events: [
              logEvent(
                "DELIVERY",
                qty > 0
                  ? `${delivery.vehicleLabel} delivered ${qty} ${itemLabel} to ${shelter?.name ?? "the shelter"}. Handover confirmed by shelter staff.`
                  : `${delivery.vehicleLabel} reached ${shelter?.name ?? "the shelter"} with nothing left allocated to it.`,
              ),
              ...state.events,
            ],
          };
        }
        default:
          return state;
      }
    }),
  initOperations: async () => {
    if (get().dataMode === "live") return;
    if (get().opsStatus === "loading") return;
    set({ opsStatus: "loading" });
    const now = Date.now();
    try {
      const shelters = get().shelters;
      const entries = await Promise.all(
        shelters.map(async (s) => {
          const snap = isValidLatLng(s.geo) ? await forecastService.forecastFor(s.geo, now) : null;
          return [s.id, snap] as const;
        }),
      );
      const forecasts: Record<string, ForecastSnapshot> = {};
      for (const [id, snap] of entries) if (snap) forecasts[id] = snap;
      const reservations = initialReservations(now);
      let { needs, shelters: next } = withRecalculated(
        { shelters: get().shelters, needs: {}, forecasts, reservations },
        "all",
        now,
      );
      // Decisions shelters made before the page opened (sample data).
      needs = { ...needs };
      for (const d of SAMPLE_PRIOR_DECISIONS) {
        const need = needs[d.shelterId];
        if (!need) continue;
        let rec = decideNeedOp(
          need,
          d.item,
          { kind: "edit", quantity: d.approved },
          "shelter liaison (sample)",
          new Date(now - 90 * 60_000).toISOString(),
        );
        if (d.delivered > 0)
          rec = recordNeedDelivery(rec, d.item, d.delivered, "sample", new Date(now - 60 * 60_000).toISOString());
        needs[d.shelterId] = rec;
      }
      const inbound = inboundByShelter(reservations);
      next = next.map((s) => syncDemands(s, needs[s.id], inbound[s.id]));
      set({ forecasts, needs, shelters: next, reservations, opsStatus: "ready" });
    } catch (err) {
      console.error("Could not load demand data:", err);
      set({ opsStatus: "error" });
    }
  },

  recalculateShelter: (shelterId) => set((state) => withRecalculated(state, [shelterId])),

  decideNeed: (shelterId, item, decision) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const need = state.needs[shelterId];
    if (!need) return { ok: false, message: "There is no suggestion for this shelter yet." };
    try {
      const next = decideNeedOp(need, item, decision, "you (sample mode, not signed in)", new Date().toISOString());
      const shelterName = state.shelters.find((s) => s.id === shelterId)?.name ?? shelterId;
      const n = next.items[item];
      const verb = decision.kind === "accept" ? "accepted" : decision.kind === "edit" ? "set" : "rejected";
      const message =
        decision.kind === "reject"
          ? `${shelterName} rejected the ${SUPPLY_LABEL[item].one} suggestion.`
          : `${shelterName} ${verb} ${n.approved} ${SUPPLY_LABEL[item].many} for tonight.`;
      set({
        needs: { ...state.needs, [shelterId]: next },
        shelters: state.shelters.map((s) =>
          s.id === shelterId ? syncDemands(s, next, inboundByShelter(state.reservations)[s.id]) : s,
        ),
        events: [opsEvent("RESERVATION", message), ...state.events],
      });
      return { ok: true, message };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not save the decision." };
    }
  },

  updateShelterCounts: (shelterId, occupancy, stock) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= 5000;
    if (!valid(occupancy) || !valid(stock.BLANKET) || !valid(stock.JACKET)) {
      return { ok: false, message: "Counts must be whole numbers between 0 and 5000." };
    }
    const state = get();
    const shelter = state.shelters.find((s) => s.id === shelterId);
    if (!shelter) return { ok: false, message: "Unknown shelter." };
    const shelters = state.shelters.map((s) =>
      s.id === shelterId ? { ...s, occupancy, stock: { ...stock }, stockVerifiedAt: Date.now() } : s,
    );
    const recalculated = withRecalculated({ ...state, shelters }, [shelterId]);
    const message = `${shelter.name} updated tonight's count: ${occupancy} people, ${stock.BLANKET} blankets, ${stock.JACKET} jackets. Suggestion recalculated.`;
    set({
      ...recalculated,
      events: [opsEvent("ALERT", message), ...state.events],
    });
    return { ok: true, message };
  },

  claimStock: (req) => {
    if (get().dataMode === "live") return { kind: "invalid", status: 400, reason: LIVE_WRITE.message };
    const state = get();
    const out = claimOp(state.centres, state.reservations, req, Date.now());
    if (out.result.kind === "reserved") {
      const centre = state.centres.find((c) => c.id === req.centreId)?.name ?? req.centreId;
      const vol = state.volunteers.find((v) => v.id === req.volunteerId)?.name ?? "A volunteer";
      const message = `${vol} reserved ${units(req.quantity, req.item)} at ${centre}. Hold expires in 15 minutes.`;
      set({
        centres: out.centres,
        reservations: out.reservations,
        ...withRecalculated({ ...state, reservations: out.reservations }, [req.shelterId]),
        events: [opsEvent("RESERVATION", message), ...state.events],
      });
    }
    return out.result;
  },

  collect: (reservationId) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const r = state.reservations.find((x) => x.id === reservationId);
    const line = r && findLine(state.centres, r.centreId, r.item);
    if (!r || !line) return { ok: false, message: "Reservation not found." };
    try {
      const out = collectReservation(line, r, Date.now());
      const message = `Collected ${units(r.quantity, r.item)} from ${state.centres.find((c) => c.id === r.centreId)?.name}.`;
      set({
        centres: writeLine(state.centres, out.line),
        reservations: replaceReservation(state.reservations, out.reservation),
        events: [opsEvent("DISPATCH", message), ...state.events],
      });
      return { ok: true, message };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not collect." };
    }
  },

  deliver: (reservationId, pin) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const r = state.reservations.find((x) => x.id === reservationId);
    const line = r && findLine(state.centres, r.centreId, r.item);
    if (!r || !line) return { ok: false, message: "Reservation not found." };
    const expected = SAMPLE_HANDOVER_PINS[r.shelterId];
    if (!expected) return { ok: false, message: "This shelter has no handover PIN set." };
    try {
      const now = Date.now();
      const out = deliverReservation(line, r, expected, pin, now);
      const supply = supplyItemFor(r.item);
      const needs = { ...state.needs };
      const shelters = state.shelters.map((s) => {
        if (s.id !== r.shelterId || !supply) return s;
        const need = needs[s.id];
        if (need && need.items[supply].status !== "PENDING_REVIEW") {
          needs[s.id] = recordNeedDelivery(need, supply, r.quantity, r.volunteerId, new Date(now).toISOString());
        }
        return { ...s, stock: { ...s.stock, [supply]: s.stock[supply] + r.quantity } };
      });
      const reservations = replaceReservation(state.reservations, out.reservation);
      const shelterName = state.shelters.find((s) => s.id === r.shelterId)?.name ?? "the shelter";
      const message = `Handover confirmed with PIN: ${units(r.quantity, r.item)} at ${shelterName}.`;
      set({
        centres: writeLine(state.centres, out.line),
        reservations,
        ...withRecalculated({ shelters, needs, forecasts: state.forecasts, reservations }, [r.shelterId], now),
        events: [opsEvent("DELIVERY", message), ...state.events],
      });
      return { ok: true, message };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not confirm the handover." };
    }
  },

  cancelReservation: (reservationId) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const r = state.reservations.find((x) => x.id === reservationId);
    const line = r && findLine(state.centres, r.centreId, r.item);
    if (!r || !line) return { ok: false, message: "Reservation not found." };
    if (r.status !== "HELD") return { ok: false, message: "Only a hold that has not been collected can be cancelled." };
    const out = reduceHold(line, r, 0);
    const cancelled: Reservation = {
      ...out.reservation,
      status: "CANCELLED",
      releaseReason: "CANCELLED",
      releasedAt: Date.now(),
      quantity: r.quantity,
    };
    const reservations = replaceReservation(state.reservations, cancelled);
    const message = `Hold cancelled: ${units(r.quantity, r.item)} returned to available stock.`;
    set({
      centres: writeLine(state.centres, out.line),
      reservations,
      ...withRecalculated({ ...state, reservations }, [r.shelterId]),
      events: [opsEvent("RESERVATION", message), ...state.events],
    });
    return { ok: true, message };
  },

  sweepHolds: () => {
    if (get().dataMode === "live") return;
    const state = get();
    const now = Date.now();
    const out = sweep(state.centres, state.reservations, now);
    if (out.released.length === 0) return;
    const centreName = (id: string) => state.centres.find((c) => c.id === id)?.name ?? id;
    const messages = out.released.map(
      (r) => `Hold expired after 15 minutes: ${units(r.quantity, r.item)} returned to ${centreName(r.centreId)} stock.`,
    );
    const notices: VolunteerNotice[] = out.released.map((r) => ({
      id: nextId("notice"),
      volunteerId: r.volunteerId,
      at: now,
      kind: "HOLD_EXPIRED",
      message: `Your hold on ${units(r.quantity, r.item)} at ${centreName(r.centreId)} expired and was released. Claim again if you still need it.`,
      reservationId: r.id,
      acknowledged: false,
    }));
    set({
      centres: out.centres,
      reservations: out.reservations,
      ...withRecalculated(
        { ...state, reservations: out.reservations },
        [...new Set(out.released.map((r) => r.shelterId))],
        now,
      ),
      notices: [...notices, ...state.notices],
      events: [...messages.map((m) => opsEvent("ALERT", m)).toReversed(), ...state.events],
      announcement: { id: ++announceCounter, text: messages.join(" ") },
    });
  },

  addDonation: (centreId, itemType, quantity, donorRef) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const centre = state.centres.find((c) => c.id === centreId);
    if (!centre) return { ok: false, message: "Choose a collection centre." };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5000) {
      return { ok: false, message: "Quantity must be a whole number from 1 to 5000." };
    }
    const donor = donorRef.trim().slice(0, 80) || "Walk-in donor";
    const batch: IntakeBatch = {
      id: `intake-${Date.now().toString(36)}-${state.intake.length + 1}`,
      centreId,
      donorRef: donor,
      itemType,
      quantity,
      receivedMinutesAgo: 0,
      status: "PENDING",
    };
    const message = `${centre.name} logged ${quantity} ${ITEM_TYPE_LABEL[itemType].toLowerCase()} from ${donor}. They become available after the intake check.`;
    set({ intake: [batch, ...state.intake], events: [opsEvent("RESERVATION", message), ...state.events] });
    return { ok: true, message };
  },

  processIntake: (batchId, accepted, size, reasons) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const batch = state.intake.find((b) => b.id === batchId);
    if (!batch || batch.status !== "PENDING") return { ok: false, message: "This batch was already processed." };
    if (!Number.isInteger(accepted) || accepted < 0 || accepted > batch.quantity) {
      return { ok: false, message: `Accepted must be a whole number from 0 to ${batch.quantity}.` };
    }
    const rejected = batch.quantity - accepted;
    if (rejected > 0 && reasons.length === 0) return { ok: false, message: "Record why items were rejected." };
    const centres = state.centres.map((c) => {
      if (c.id !== batch.centreId) return c;
      const has = c.inventory.some((i) => i.itemType === batch.itemType);
      const inventory = has
        ? c.inventory.map((i) =>
            i.itemType === batch.itemType
              ? { ...i, availableQty: i.availableQty + accepted, version: i.version + 1 }
              : i,
          )
        : [
            ...c.inventory,
            {
              itemType: batch.itemType,
              label: ITEM_TYPE_LABEL[batch.itemType],
              availableQty: accepted,
              reservedQty: 0,
              collectedQty: 0,
              deliveredQty: 0,
              version: 1,
            },
          ];
      return { ...c, inventory };
    });
    const centreName = state.centres.find((c) => c.id === batch.centreId)?.name ?? "";
    const message = `${centreName} intake: ${accepted} of ${batch.quantity} ${ITEM_TYPE_LABEL[batch.itemType].toLowerCase()} passed checks and are now available${rejected ? `; ${rejected} rejected (${reasons.join(", ")})` : ""}.`;
    set({
      centres,
      intake: state.intake.map((b) =>
        b.id === batchId
          ? {
              ...b,
              status: "PROCESSED" as const,
              result: { accepted, rejected, size, reasons, processedAt: Date.now() },
            }
          : b,
      ),
      events: [opsEvent("RESERVATION", message), ...state.events],
    });
    return { ok: true, message };
  },

  proposeDemandChange: (shelterId, item, newApproved) => {
    if (get().dataMode === "live") return null;
    const state = get();
    const need = state.needs[shelterId];
    const shelter = state.shelters.find((s) => s.id === shelterId);
    if (!need || !shelter || !Number.isInteger(newApproved) || newApproved < 0) return null;
    const inventoryItem = INVENTORY_ITEM_FOR_SUPPLY[item];
    const previousOutstanding = outstandingForItem(need.items[item]).approved;
    const delivered = need.items[item].deliveredAgainstApproval;
    const inbound = inboundByShelter(state.reservations);
    const candidates = state.shelters
      .filter((s) => s.id !== shelterId)
      .map((s) => {
        const n = state.needs[s.id];
        const approved = n ? outstandingForItem(n.items[item]).approved : 0;
        return {
          shelterId: s.id,
          name: s.name,
          // Only demand a shelter has approved is a valid destination.
          uncovered: Math.max(0, approved - (inbound[s.id]?.[item] ?? 0)),
          distanceKm:
            isValidLatLng(shelter.geo) && isValidLatLng(s.geo)
              ? Math.round(haversineKm(shelter.geo, s.geo) * 10) / 10
              : 999,
        };
      });
    const plan = planDemandChange({
      shelterId,
      item: inventoryItem,
      previousOutstanding,
      newOutstanding: Math.max(0, newApproved - delivered),
      allocations: state.reservations,
      candidates,
    });
    const change: RouteChange = {
      id: nextId("change"),
      shelterId,
      item,
      fromApproved: need.items[item].approved ?? 0,
      toApproved: newApproved,
      plan,
      status: "PROPOSED",
      createdAt: Date.now(),
    };
    // A plan that moves nothing needs no review: the caller applies the edit directly.
    const movesStock = plan.holdAdjustments.length + plan.diversions.length + plan.returnToCentre.length > 0;
    if (!movesStock) return { ...change, status: "DISMISSED" };
    set({
      routeChanges: [
        change,
        ...state.routeChanges.filter((c) => !(c.shelterId === shelterId && c.item === item && c.status === "PROPOSED")),
      ],
    });
    return change;
  },

  confirmRouteChange: (id) => {
    if (get().dataMode === "live") return LIVE_WRITE;
    const state = get();
    const change = state.routeChanges.find((c) => c.id === id);
    if (!change || change.status !== "PROPOSED") return { ok: false, message: "This change is no longer open." };
    const need = state.needs[change.shelterId];
    if (!need) return { ok: false, message: "The shelter's need record is missing." };
    const now = Date.now();
    let centres = state.centres;
    let reservations = state.reservations;
    const notices: VolunteerNotice[] = [];
    const shelterName = (sid: string) => state.shelters.find((s) => s.id === sid)?.name ?? sid;

    // 1. Holds not collected yet: give the surplus back to available stock.
    for (const adj of change.plan.holdAdjustments) {
      const r = reservations.find((x) => x.id === adj.reservationId);
      const line = r && findLine(centres, r.centreId, r.item);
      if (!r || !line || r.status !== "HELD" || r.quantity !== adj.fromQuantity) {
        return { ok: false, message: "A hold changed since this plan was made. Review the plan again." };
      }
      const out = reduceHold(line, r, adj.toQuantity);
      centres = writeLine(centres, out.line);
      reservations = replaceReservation(reservations, out.reservation);
      notices.push({
        id: nextId("notice"),
        volunteerId: r.volunteerId,
        at: now,
        kind: "HOLD_REDUCED",
        message: `${shelterName(change.shelterId)} needs less. Your hold is now ${adj.toQuantity} (was ${adj.fromQuantity}).`,
        reservationId: r.id,
        acknowledged: false,
      });
    }

    // 2. Stock on the road: split the load so each part has its own destination.
    const onBoard = new Map<string, number>();
    for (const d of change.plan.diversions)
      onBoard.set(d.reservationId, (onBoard.get(d.reservationId) ?? 0) + d.quantity);
    for (const ret of change.plan.returnToCentre)
      onBoard.set(ret.reservationId, (onBoard.get(ret.reservationId) ?? 0) + ret.quantity);
    for (const [rid, moved] of onBoard) {
      const r = reservations.find((x) => x.id === rid);
      if (!r || r.status !== "COLLECTED" || r.quantity < moved) {
        return { ok: false, message: "A load changed since this plan was made. Review the plan again." };
      }
      reservations = replaceReservation(reservations, { ...r, quantity: r.quantity - moved });
    }
    for (const d of change.plan.diversions) {
      const r = state.reservations.find((x) => x.id === d.reservationId)!;
      const split: Reservation = {
        ...r,
        id: nextId("res"),
        requestId: nextId("req"),
        quantity: d.quantity,
        shelterId: d.toShelterId,
      };
      reservations = [split, ...reservations];
      notices.push({
        id: nextId("notice"),
        volunteerId: r.volunteerId,
        at: now,
        kind: "DIVERSION",
        message: `Route change confirmed: drop ${d.quantity} at ${d.toShelterName} (${d.distanceKm} km from ${shelterName(change.shelterId)}, straight line). The shelter confirms the handover with its PIN.`,
        reservationId: split.id,
        acknowledged: false,
      });
    }
    for (const ret of change.plan.returnToCentre) {
      const r = state.reservations.find((x) => x.id === ret.reservationId)!;
      const line = findLine(centres, r.centreId, r.item);
      if (line) {
        // Returned units go back on the shelf when the volunteer confirms the drop-off.
        const split: Reservation = {
          ...r,
          id: nextId("res"),
          requestId: nextId("req"),
          quantity: ret.quantity,
          shelterId: `return:${r.centreId}`,
        };
        reservations = [split, ...reservations];
        notices.push({
          id: nextId("notice"),
          volunteerId: r.volunteerId,
          at: now,
          kind: "RETURN",
          message: `Return ${ret.quantity} to ${state.centres.find((c) => c.id === r.centreId)?.name}. Confirm when they are back on the shelf.`,
          reservationId: split.id,
          acknowledged: false,
        });
      }
    }

    // 3. The shelter's new approved quantity.
    const decided = decideNeedOp(
      need,
      change.item,
      { kind: "edit", quantity: change.toApproved, note: "Changed while stock was allocated" },
      "coordinator (sample mode, not signed in)",
      new Date(now).toISOString(),
    );
    // Units already received still count against the new approval.
    const withDelivered = recordNeedDelivery(
      decided,
      change.item,
      need.items[change.item].deliveredAgainstApproval,
      "system",
      new Date(now).toISOString(),
    );
    const needs = { ...state.needs, [change.shelterId]: withDelivered };
    const affected = [change.shelterId, ...change.plan.diversions.map((d) => d.toShelterId)];
    const shelters = state.shelters.map((s) =>
      s.id === change.shelterId ? syncDemands(s, withDelivered, inboundByShelter(reservations)[s.id]) : s,
    );
    const deliveries = state.deliveries.map((d) => {
      const r = reservations.find((x) => x.id === `res-${d.id}`);
      return r && r.quantity !== d.quantity && d.status !== "DELIVERED" ? { ...d, quantity: r.quantity } : d;
    });
    const message = `Route change confirmed for ${shelterName(change.shelterId)}: ${SUPPLY_LABEL[change.item].many} ${change.fromApproved} → ${change.toApproved}. ${notices.length} volunteer notice(s) sent.`;
    set({
      centres,
      reservations,
      deliveries,
      ...withRecalculated({ shelters, needs, forecasts: state.forecasts, reservations }, affected, now),
      routeChanges: state.routeChanges.map((c) =>
        c.id === id ? { ...c, status: "CONFIRMED" as const, decidedAt: now } : c,
      ),
      notices: [...notices, ...state.notices],
      events: [opsEvent("ALERT", message), ...state.events],
    });
    return { ok: true, message };
  },

  dismissRouteChange: (id) =>
    set((state) => ({
      routeChanges: state.routeChanges.map((c) =>
        c.id === id ? { ...c, status: "DISMISSED" as const, decidedAt: Date.now() } : c,
      ),
    })),

  acknowledgeNotice: (id) =>
    set((state) => {
      const notice = state.notices.find((n) => n.id === id);
      if (!notice || notice.acknowledged) return state;
      let centres = state.centres;
      let reservations = state.reservations;
      let events = state.events;
      // Confirming a return puts the units back on the centre's shelf.
      if (notice.kind === "RETURN" && notice.reservationId) {
        const r = reservations.find((x) => x.id === notice.reservationId);
        const line = r && findLine(centres, r.centreId, r.item);
        if (r && line && r.status === "COLLECTED") {
          centres = writeLine(centres, {
            ...line,
            available: line.available + r.quantity,
            collected: Math.max(0, line.collected - r.quantity),
            version: line.version + 1,
          });
          reservations = replaceReservation(reservations, {
            ...r,
            status: "RELEASED",
            releaseReason: "ADJUSTED",
            releasedAt: Date.now(),
          });
          events = [
            opsEvent("RESERVATION", `${units(r.quantity, r.item)} returned to the centre and are available again.`),
            ...events,
          ];
        }
      }
      return {
        centres,
        reservations,
        events,
        notices: state.notices.map((n) => (n.id === id ? { ...n, acknowledged: true } : n)),
      };
    }),

  toggleLayer: (layer) => set((state) => ({ layers: { ...state.layers, [layer]: !state.layers[layer] } })),
  enterLiveMode: () => {
    if (get().dataMode === "live" && get().liveSync?.state !== "signed-out") return;
    trafficRegistry.world = null;
    trafficRegistry.people = null;
    set((state) => ({
      dataMode: "live",
      liveSync: { state: "loading", updatedAt: null, message: null, unplaced: [], partial: [] },
      centres: [],
      shelters: [],
      volunteers: [],
      vehicles: [],
      deliveries: [],
      events: [],
      reservations: [],
      intake: [],
      needs: {},
      forecasts: {},
      routeChanges: [],
      notices: [],
      simStatus: {},
      peopleStatus: {},
      selectedEntity: null,
      hoveredEntity: null,
      opsStatus: "ready",
      simNonce: state.simNonce + 1,
    }));
  },
  applyLiveSnapshot: (snapshot) =>
    set((state) => {
      if (state.dataMode !== "live") return state;
      const centres = reconcile(state.centres, snapshot.centres);
      const shelters = reconcile(state.shelters, snapshot.shelters);
      const x = snapshot.extras;
      // A module whose read failed keeps its previous value instead of going blank.
      const keep = (name: string) => x?.failed.includes(name) ?? true;
      const extras = x
        ? {
            ...(keep("reservations") ? {} : { reservations: x.reservations }),
            ...(keep("volunteers") ? {} : { volunteers: reconcile(state.volunteers, x.volunteers) }),
            ...(keep("vans") ? {} : { vehicles: x.vehicles }),
            ...(keep("donations") ? {} : { intake: x.intake }),
            ...(keep("demand") ? {} : { needs: x.needs }),
            ...(keep("forecasts") ? {} : { forecasts: x.forecasts }),
            ...(keep("activity") ? {} : { events: x.events }),
          }
        : {};
      // A selection whose record is gone clears instead of pointing at nothing.
      const sel = state.selectedEntity;
      const gone =
        sel &&
        ((sel.kind === "centre" && !centres.some((c) => c.id === sel.id)) ||
          (sel.kind === "shelter" && !shelters.some((s) => s.id === sel.id)));
      const partial = x?.failed ?? [];
      return {
        centres,
        shelters,
        ...extras,
        liveSync: {
          state: "ready",
          updatedAt: Date.now(),
          message: partial.length ? `Couldn't refresh ${partial.join(", ")}. Showing the last values.` : null,
          unplaced: snapshot.unplaced,
          partial,
        },
        ...(gone ? { selectedEntity: null } : {}),
      };
    }),
  setLiveSyncError: (message) =>
    set((state) =>
      state.dataMode === "live"
        ? {
            liveSync: {
              state: "error",
              updatedAt: state.liveSync?.updatedAt ?? null,
              message,
              unplaced: state.liveSync?.unplaced ?? [],
              partial: state.liveSync?.partial ?? [],
            },
          }
        : state,
    ),
  leaveLiveMode: () => {
    if (get().dataMode !== "live") return;
    if (!sampleDataPolicy.allowed) {
      // Production: signing out (or being signed out) empties the village. It
      // never falls back to the sample dataset.
      if (get().liveSync?.state === "signed-out") return;
      trafficRegistry.world = null;
      trafficRegistry.people = null;
      set((state) => ({
        liveSync: SIGNED_OUT,
        centres: [],
        shelters: [],
        volunteers: [],
        vehicles: [],
        deliveries: [],
        events: [],
        reservations: [],
        intake: [],
        needs: {},
        forecasts: {},
        routeChanges: [],
        notices: [],
        simStatus: {},
        peopleStatus: {},
        selectedEntity: null,
        hoveredEntity: null,
        simNonce: state.simNonce + 1,
      }));
      return;
    }
    set((state) => ({
      dataMode: "sample",
      liveSync: null,
      centres: INITIAL_DONATION_CENTRES,
      shelters: INITIAL_SHELTERS,
      volunteers: INITIAL_VOLUNTEERS,
      vehicles: VEHICLES,
      deliveries: INITIAL_DELIVERIES,
      events: INITIAL_EVENTS,
      intake: INITIAL_INTAKE,
      reservations: [],
      needs: {},
      forecasts: {},
      routeChanges: [],
      notices: [],
      selectedEntity: null,
      hoveredEntity: null,
      simStatus: initialSimStatus(),
      opsStatus: "idle",
      simNonce: state.simNonce + 1,
    }));
    void get().initOperations();
  },
  announce: (text) => set({ announcement: { id: ++announceCounter, text } }),
}));
