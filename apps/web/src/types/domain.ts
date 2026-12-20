import type { LatLng } from "@blanketrun/domain";

export type Coordinates3D = [number, number, number];

export type ItemType = "THERMAL_BLANKET" | "WINTER_COAT" | "SLEEPING_BAG";

export type ShelterUrgency = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type DeliveryStatus = "RESERVED" | "COLLECTED" | "IN_TRANSIT" | "DELIVERED";

export type VolunteerStatus = "IDLE" | "ASSIGNED" | "EN_ROUTE_PICKUP" | "DELIVERING";

export interface InventoryItem {
  itemType: ItemType;
  label: string;
  /** Free to claim. */
  availableQty: number;
  /** Held by active reservations, not yet collected. */
  reservedQty: number;
  /** Collected by a volunteer and on the road. */
  collectedQty: number;
  /** Handed over at shelters this session. */
  deliveredQty: number;
  version: number;
}

export interface DonationCentre {
  id: string;
  name: string;
  district: string;
  coordinates: Coordinates3D;
  /** Geographic position (sample locations in the demo dataset). Null if unknown. */
  geo: LatLng | null;
  rotationY?: number;
  inventory: InventoryItem[];
  status: "ONLINE" | "LOW_STOCK";
}

export interface ShelterDemand {
  id: string;
  itemType: ItemType;
  label: string;
  requestedQty: number;
  fulfilledQty: number;
}

export interface Shelter {
  id: string;
  name: string;
  district: string;
  coordinates: Coordinates3D;
  rotationY?: number;
  geo: LatLng | null;
  occupancy: number;
  /** Beds. Null when the source doesn't record it (until a manager enters it). */
  capacity: number | null;
  /** The API's record version, sent back with count updates so a stale edit is refused (live data only). */
  version?: number;
  /** Blankets and jackets the shelter already holds (last verified count). */
  stock: { BLANKET: number; JACKET: number };
  /** Sample data: minutes before page load the stock was last counted. */
  stockVerifiedMinutesAgo?: number;
  /** Epoch ms of a count made while the page is open. */
  stockVerifiedAt?: number;
  /**
   * Approved requests. Blanket and jacket rows are derived from the cold-wave
   * need record once the shelter decides; other items are entered directly.
   */
  demands: ShelterDemand[];
  /** Derived from tonight's forecast and the need record (absent without a forecast). */
  demandSignal?: {
    urgency: "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
    nightMinC: number;
    bandLabel: string;
    /** Recommended additional units nothing covers yet (suggestion minus inbound). Absent when not known. */
    uncovered?: { BLANKET: number; JACKET: number };
  };
}

export interface Volunteer {
  id: string;
  name: string;
  role: string;
  coatColor: string;
  coordinates: Coordinates3D;
  rotationY?: number;
  status: VolunteerStatus;
  /** Whether the volunteer is currently on shift (sample data). */
  onShift: boolean;
  assignedCentreId?: string;
  /** Shelter the volunteer is stationed at, for on-site roles such as liaison. */
  stationedAtShelterId?: string;
}

export interface Vehicle {
  id: string;
  label: string;
  kind: "Cargo van" | "Hatchback";
  /** Cargo slots: a folded blanket or jacket takes 1, a sleeping bag 2. */
  capacitySlots: number;
  /** Slots not taken by active runs (live data only). */
  freeSlots?: number;
}

export interface Delivery {
  id: string;
  vehicleId: string;
  vehicleLabel: string;
  volunteerId: string;
  volunteerName: string;
  centreId: string;
  shelterId: string;
  itemType: ItemType;
  quantity: number;
  status: DeliveryStatus;
  /** Seconds after the scenario starts that the van leaves the depot. */
  departAt: number;
  /** Cruising speed in world units per second. Routes come from the road graph. */
  cruiseSpeed: number;
}

export interface ActivityEvent {
  id: string;
  /** Epoch ms in the visitor's clock, for events that happen while the page is open. */
  at?: number;
  /** For sample events: how long before the page loaded they happened. */
  minutesAgo?: number;
  type: "RESERVATION" | "DISPATCH" | "DELIVERY" | "ALERT";
  message: string;
  /** True for events produced by the demonstration simulation. */
  simulated?: boolean;
}

/**
 * Unnamed shelter staff who receive deliveries at the door. They exist so
 * that unloading has someone on the receiving end; they carry no profile.
 */
export interface ShelterStaff {
  id: string;
  shelterId: string;
  coatColor: string;
}

export type GarmentSize = "ADULT" | "CHILD" | "MIXED";

/**
 * Donations waiting at a centre's intake table. Nothing here is available
 * stock until it passes the checks; rejected items never enter inventory.
 */
export interface IntakeBatch {
  id: string;
  centreId: string;
  /** Anonymous reference only. No donor personal details are stored. */
  donorRef: string;
  itemType: ItemType;
  quantity: number;
  receivedMinutesAgo: number;
  status: "PENDING" | "PROCESSED";
  result?: { accepted: number; rejected: number; size: GarmentSize; reasons: string[]; processedAt: number };
}

export type EntityKind = "centre" | "shelter" | "delivery" | "volunteer";

export type SelectedEntity = { kind: EntityKind; id: string } | null;

export type CameraPreset = "overview" | "centres" | "shelters" | "deliveries";
