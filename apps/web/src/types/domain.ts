export type Coordinates3D = [number, number, number];

export type ItemType = "THERMAL_BLANKET" | "WINTER_COAT" | "SLEEPING_BAG";

export type ShelterUrgency = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type DeliveryStatus = "RESERVED" | "COLLECTED" | "IN_TRANSIT" | "DELIVERED";

export type VolunteerStatus = "IDLE" | "ASSIGNED" | "EN_ROUTE_PICKUP" | "DELIVERING";

export interface InventoryItem {
  itemType: ItemType;
  label: string;
  availableQty: number;
  reservedQty: number;
  version: number;
}

export interface DonationCentre {
  id: string;
  name: string;
  district: string;
  coordinates: Coordinates3D;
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
  occupancy: number;
  capacity: number;
  demands: ShelterDemand[];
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

export interface Delivery {
  id: string;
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

export type EntityKind = "centre" | "shelter" | "delivery" | "volunteer";

export type SelectedEntity = { kind: EntityKind; id: string } | null;

export type CameraPreset = "overview" | "centres" | "shelters";
