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
  urgency: ShelterUrgency;
}

export interface Shelter {
  id: string;
  name: string;
  district: string;
  coordinates: Coordinates3D;
  rotationY?: number;
  occupancy: number;
  capacity: number;
  urgency: ShelterUrgency;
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
  assignedCentreId?: string;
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
  timestamp: string;
  type: "RESERVATION" | "DISPATCH" | "DELIVERY" | "ALERT";
  message: string;
}

export type EntityKind = "centre" | "shelter" | "delivery" | "volunteer";

export type SelectedEntity = { kind: EntityKind; id: string } | null;

export type CameraPreset = "overview" | "centres" | "shelters";
