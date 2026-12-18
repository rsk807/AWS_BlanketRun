import type { ActivityEvent, Delivery, DonationCentre, Shelter, ShelterStaff, Volunteer } from "@/types/domain";

/**
 * SAMPLE DATA. Static preview dataset for the Phase 1 frontend; it is not
 * fetched from AWS. See `data-source.ts`. Replace with API-backed state when
 * the backend phase lands.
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
    rotationY: 0,
    status: "ONLINE",
    inventory: [
      {
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        availableQty: 84,
        reservedQty: 18,
        version: 4,
      },
      {
        itemType: "WINTER_COAT",
        label: "Insulated Coats",
        availableQty: 32,
        reservedQty: 6,
        version: 2,
      },
    ],
  },
  {
    id: "centre-harbor",
    name: "Harbor Ice Depot",
    district: "West Crossing",
    coordinates: [-8.8, 0, 3.6],
    rotationY: Math.PI,
    status: "ONLINE",
    inventory: [
      {
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        availableQty: 46,
        reservedQty: 12,
        version: 7,
      },
      {
        itemType: "SLEEPING_BAG",
        label: "Sub-Zero Sleeping Bags",
        availableQty: 24,
        reservedQty: 6,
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
    rotationY: -Math.PI / 2,
    occupancy: 54,
    capacity: 60,
    demands: [
      {
        id: "dem-101",
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        requestedQty: 30,
        fulfilledQty: 12,
      },
      {
        id: "dem-102",
        itemType: "WINTER_COAT",
        label: "Insulated Coats",
        requestedQty: 15,
        fulfilledQty: 6,
      },
    ],
  },
  {
    id: "shelter-cedarvale",
    name: "Cedarvale Night Refuge",
    district: "South Lantern",
    coordinates: [8.2, 0, 13.1],
    rotationY: Math.PI,
    occupancy: 41,
    capacity: 50,
    demands: [
      {
        id: "dem-201",
        itemType: "THERMAL_BLANKET",
        label: "Thermal Blankets",
        requestedQty: 24,
        fulfilledQty: 10,
      },
    ],
  },
  {
    id: "shelter-frostbrook",
    name: "Frostbrook Family Lodge",
    district: "South Commons",
    coordinates: [-3.6, 0, 7.2],
    rotationY: Math.PI / 2,
    occupancy: 28,
    capacity: 40,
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

export const INITIAL_EVENTS: ActivityEvent[] = [
  {
    id: "evt-2",
    minutesAgo: 4,
    type: "ALERT",
    message: "Pinecrest Hearth Shelter reported a blanket shortage (18 needed).",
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
