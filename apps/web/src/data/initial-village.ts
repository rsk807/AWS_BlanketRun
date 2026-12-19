import type {
  ActivityEvent,
  Delivery,
  DonationCentre,
  IntakeBatch,
  Shelter,
  ShelterStaff,
  Vehicle,
  Volunteer,
} from "@/types/domain";

/**
 * SAMPLE DATA. Static preview dataset for the Phase 1 frontend; it is not
 * fetched from AWS. See `data-source.ts`. Replace with API-backed state when
 * the backend phase lands.
 *
 * Geographic positions are SAMPLE LOCATIONS in central Delhi, laid out to
 * match the village (east is +x, south is +z, about 400 m per unit around
 * Connaught Place). They are not real facilities.
 *
 * Initial Winter Village spatial layout and preview state.
 * Building footprints sit 3.6 units off road centerlines so loading bays and
 * shelter porches open directly onto the cleared sidewalks.
 */
export const INITIAL_DONATION_CENTRES: DonationCentre[] = [
  {
    id: "centre-northwind",
    name: "Northwind Supply Hub",
    district: "North Ridge",
    coordinates: [-8.2, 0, -13.1],
    geo: { lat: 28.6788, lng: 77.1831 },
    rotationY: 0,
    status: "ONLINE",
    inventory: [
      {
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        availableQty: 84,
        reservedQty: 0,
        // Loaded on BR-01 for Pinecrest.
        collectedQty: 18,
        deliveredQty: 0,
        version: 4,
      },
      {
        itemType: "WINTER_COAT",
        label: "Insulated Coats",
        availableQty: 32,
        // A claim nobody collected. Its 15-minute hold lapses shortly after
        // the page opens and the coats return to available stock once.
        reservedQty: 6,
        collectedQty: 0,
        deliveredQty: 0,
        version: 2,
      },
    ],
  },
  {
    id: "centre-harbor",
    name: "Harbor Ice Depot",
    district: "West Crossing",
    coordinates: [-8.8, 0, 3.6],
    geo: { lat: 28.6185, lng: 77.1806 },
    rotationY: Math.PI,
    status: "ONLINE",
    inventory: [
      {
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        availableQty: 46,
        reservedQty: 0,
        // Loaded on BR-02 for Cedarvale.
        collectedQty: 12,
        deliveredQty: 0,
        version: 7,
      },
      {
        itemType: "SLEEPING_BAG",
        label: "Sub-Zero Sleeping Bags",
        availableQty: 24,
        reservedQty: 0,
        // Loaded on BR-03 for Frostbrook.
        collectedQty: 6,
        deliveredQty: 0,
        version: 3,
      },
    ],
  },
];

export const INITIAL_SHELTERS: Shelter[] = [
  {
    id: "shelter-pinecrest",
    name: "Pinecrest Hearth Shelter",
    district: "East Pines",
    coordinates: [13.1, 0, -7.8],
    geo: { lat: 28.6593, lng: 77.2704 },
    rotationY: -Math.PI / 2,
    occupancy: 54,
    capacity: 60,
    stock: { BLANKET: 60, JACKET: 20 },
    stockVerifiedMinutesAgo: 95,
    // Blanket and jacket rows are filled from the cold-wave need record.
    demands: [],
  },
  {
    id: "shelter-cedarvale",
    name: "Cedarvale Night Refuge",
    district: "South Lantern",
    coordinates: [8.2, 0, 13.1],
    geo: { lat: 28.5844, lng: 77.2504 },
    rotationY: Math.PI,
    occupancy: 41,
    capacity: 50,
    stock: { BLANKET: 58, JACKET: 36 },
    stockVerifiedMinutesAgo: 40,
    demands: [],
  },
  {
    id: "shelter-frostbrook",
    name: "Frostbrook Family Lodge",
    district: "South Commons",
    coordinates: [-3.6, 0, 7.2],
    geo: { lat: 28.6056, lng: 77.2019 },
    rotationY: Math.PI / 2,
    occupancy: 28,
    capacity: 40,
    stock: { BLANKET: 40, JACKET: 20 },
    stockVerifiedMinutesAgo: 210,
    demands: [
      {
        id: "dem-301",
        itemType: "SLEEPING_BAG",
        label: "Sub-Zero Sleeping Bags",
        requestedQty: 14,
        fulfilledQty: 8,
      },
    ],
  },
];

export const INITIAL_VOLUNTEERS: Volunteer[] = [
  {
    id: "vol-maya",
    name: "Maya Lin",
    role: "Lead Runner",
    coatColor: "#38bdf8",
    coordinates: [-6.1, 0, -10.8],
    rotationY: 0.45,
    status: "ASSIGNED",
    onShift: true,
    assignedCentreId: "centre-northwind",
  },
  {
    id: "vol-arjun",
    name: "Arjun Mehta",
    role: "Fleet Volunteer",
    coatColor: "#f59e0b",
    coordinates: [-6.4, 0, 1.4],
    rotationY: -0.35,
    status: "DELIVERING",
    onShift: true,
    assignedCentreId: "centre-harbor",
  },
  {
    id: "vol-elena",
    name: "Elena Rostova",
    role: "Shelter Liaison",
    coatColor: "#e11d48",
    coordinates: [10.8, 0, -5.8],
    rotationY: -1.8,
    status: "IDLE",
    onShift: true,
    stationedAtShelterId: "shelter-pinecrest",
  },
  {
    id: "vol-kofi",
    name: "Kofi Mensah",
    role: "Fleet Volunteer",
    coatColor: "#14b8a6",
    coordinates: [-11.2, 0, 1.6],
    rotationY: 0.6,
    status: "ASSIGNED",
    onShift: true,
    assignedCentreId: "centre-harbor",
  },
];

/**
 * Demonstration dispatch scenario. Each van has a fixed origin depot,
 * destination shelter and departure time; routes are computed from the road
 * network at runtime. Completing a run only updates this sample state.
 */
export const INITIAL_DELIVERIES: Delivery[] = [
  {
    id: "del-aurora",
    vehicleId: "BR-02",
    vehicleLabel: "BR-02 FrostRunner",
    volunteerId: "vol-arjun",
    volunteerName: "Arjun Mehta",
    centreId: "centre-harbor",
    shelterId: "shelter-cedarvale",
    itemType: "THERMAL_BLANKET",
    quantity: 12,
    status: "RESERVED",
    departAt: 4.5,
    cruiseSpeed: 2.6,
  },
  {
    id: "del-alpha",
    vehicleId: "BR-01",
    vehicleLabel: "BR-01 SnowVan",
    volunteerId: "vol-maya",
    volunteerName: "Maya Lin",
    centreId: "centre-northwind",
    shelterId: "shelter-pinecrest",
    itemType: "THERMAL_BLANKET",
    quantity: 18,
    status: "RESERVED",
    departAt: 6.5,
    cruiseSpeed: 2.8,
  },
  {
    id: "del-ridge",
    vehicleId: "BR-03",
    vehicleLabel: "BR-03 Ridgeline",
    volunteerId: "vol-kofi",
    volunteerName: "Kofi Mensah",
    centreId: "centre-harbor",
    shelterId: "shelter-frostbrook",
    itemType: "SLEEPING_BAG",
    quantity: 6,
    status: "RESERVED",
    departAt: 9.5,
    cruiseSpeed: 2.4,
  },
];

export const VEHICLES: Vehicle[] = [
  { id: "BR-01", label: "BR-01 SnowVan", kind: "Cargo van", capacitySlots: 60 },
  { id: "BR-02", label: "BR-02 FrostRunner", kind: "Cargo van", capacitySlots: 40 },
  { id: "BR-03", label: "BR-03 Ridgeline", kind: "Hatchback", capacitySlots: 24 },
];

/**
 * Shelter handover PINs for the SAMPLE dataset only, shown in the shelter's
 * own view so the demo can be completed. A real deployment stores a hash set
 * by the shelter manager and never shows it to volunteers.
 */
export const SAMPLE_HANDOVER_PINS: Record<string, string> = {
  "shelter-pinecrest": "4821",
  "shelter-cedarvale": "3907",
  "shelter-frostbrook": "6154",
};

/**
 * Blanket and jacket decisions shelters made before the page opened (sample).
 * Pinecrest approved 30 blankets, of which 12 have arrived; Cedarvale 24 with
 * 10 arrived. Frostbrook has not reviewed tonight's suggestion yet.
 */
export const SAMPLE_PRIOR_DECISIONS: {
  shelterId: string;
  item: "BLANKET" | "JACKET";
  approved: number;
  delivered: number;
}[] = [
  { shelterId: "shelter-pinecrest", item: "BLANKET", approved: 30, delivered: 12 },
  { shelterId: "shelter-cedarvale", item: "BLANKET", approved: 24, delivered: 10 },
];

export const INITIAL_INTAKE: IntakeBatch[] = [
  {
    id: "intake-301",
    centreId: "centre-northwind",
    donorRef: "Walk-in donor #14",
    itemType: "THERMAL_BLANKET",
    quantity: 22,
    receivedMinutesAgo: 25,
    status: "PENDING",
  },
  {
    id: "intake-302",
    centreId: "centre-harbor",
    donorRef: "School drive, batch 3",
    itemType: "WINTER_COAT",
    quantity: 14,
    receivedMinutesAgo: 50,
    status: "PENDING",
  },
  {
    id: "intake-303",
    centreId: "centre-northwind",
    donorRef: "Walk-in donor #15",
    itemType: "WINTER_COAT",
    quantity: 9,
    receivedMinutesAgo: 8,
    status: "PENDING",
  },
];

export const INITIAL_EVENTS: ActivityEvent[] = [
  {
    id: "evt-2",
    minutesAgo: 4,
    type: "ALERT",
    message: "Pinecrest Hearth Shelter approved 30 thermal blankets for tonight (12 already received).",
  },
  {
    id: "evt-3",
    minutesAgo: 9,
    type: "RESERVATION",
    message: "Arjun Mehta reserved 12 blankets from Harbor Ice Depot.",
  },
];

/** Unnamed staff who receive deliveries at the two shelters without a volunteer liaison. */
export const SHELTER_STAFF: ShelterStaff[] = [
  { id: "staff-cedarvale", shelterId: "shelter-cedarvale", coatColor: "#475569" },
  { id: "staff-frostbrook", shelterId: "shelter-frostbrook", coatColor: "#3f6b66" },
];
