import { describe, expect, test } from "bun:test";

import { toEvents, toIntake, toVehicles, toVolunteers, type ApiReservation } from "./live-world";

const run = (over: Partial<ApiReservation>): ApiReservation => ({
  id: "r1",
  requestId: "r1",
  centreId: "harbor",
  item: "THERMAL_BLANKET",
  quantity: 3,
  volunteerId: "v1",
  shelterId: "pinecrest",
  status: "HELD",
  heldAt: 0,
  expiresAt: 0,
  ...over,
});

describe("live volunteers", () => {
  test("status comes from their active runs, and nobody gets a position", () => {
    const vols = toVolunteers(
      [
        { volunteerId: "v1", displayName: "Asha R.", status: "ACTIVE" },
        { volunteerId: "v2", displayName: "Ben K.", status: "ACTIVE" },
        { volunteerId: "v3", displayName: "Cy O.", status: "INVITED" },
      ],
      [run({ volunteerId: "v1", status: "COLLECTED" }), run({ id: "r2", volunteerId: "v2" })],
    );
    expect(vols.map((v) => [v.name, v.status, v.onShift])).toEqual([
      ["Asha R.", "DELIVERING", true],
      ["Ben K.", "ASSIGNED", true],
      ["Cy O.", "IDLE", false],
    ]);
    expect(vols.every((v) => v.coordinates.every((c) => c === 0))).toBe(true);
    // The same person keeps the same coat across refreshes.
    expect(toVolunteers([{ volunteerId: "v1", displayName: "x", status: "ACTIVE" }], [])[0]!.coatColor).toBe(
      vols[0]!.coatColor,
    );
  });
});

describe("live vans", () => {
  test("only vans in service can be picked, with their free slots", () => {
    expect(
      toVehicles([
        {
          vehicleId: "BR-01",
          label: "BR-01",
          status: "AVAILABLE",
          capacitySlots: 40,
          freeSlots: 34,
          homeCentreId: null,
          version: 1,
          position: null,
        },
        {
          vehicleId: "BR-02",
          label: "BR-02",
          status: "OUT_OF_SERVICE",
          capacitySlots: 40,
          freeSlots: 40,
          homeCentreId: null,
          version: 1,
          position: null,
        },
      ]),
    ).toEqual([{ id: "BR-01", label: "BR-01", kind: "Cargo van", capacitySlots: 40, freeSlots: 34 }]);
  });
});

describe("live intake", () => {
  test("maps batches and their recorded checks", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    const out = toIntake(
      [
        {
          centreId: "harbor",
          intakeId: "i1",
          item: "WINTER_COAT",
          quantity: 10,
          donorRef: "D-1",
          status: "PENDING",
          createdAt: "2026-12-20T09:30:00Z",
        },
        {
          centreId: "harbor",
          intakeId: "i2",
          item: "THERMAL_BLANKET",
          quantity: 5,
          donorRef: "",
          status: "PROCESSED",
          createdAt: "2026-12-20T08:00:00Z",
          accepted: 4,
          rejected: 1,
          reasons: ["Torn"],
          garmentSize: "CHILD",
          processedAt: "2026-12-20T09:00:00Z",
        },
        {
          centreId: "harbor",
          intakeId: "i3",
          item: "UNKNOWN",
          quantity: 1,
          donorRef: "",
          status: "PENDING",
          createdAt: "x",
        },
      ],
      now,
    );
    expect(out.map((b) => [b.id, b.receivedMinutesAgo, b.status])).toEqual([
      ["i1", 30, "PENDING"],
      ["i2", 120, "PROCESSED"],
    ]);
    expect(out[1]!.result).toEqual({
      accepted: 4,
      rejected: 1,
      size: "CHILD",
      reasons: ["Torn"],
      processedAt: Date.parse("2026-12-20T09:00:00Z"),
    });
  });
});

describe("live activity", () => {
  const names = new Map([
    ["harbor", "Harbor Road"],
    ["pinecrest", "Pinecrest"],
  ]);

  test("admins read the audit log by what happened and where, never who", () => {
    const events = toEvents(
      [
        {
          action: "reservation.reserved",
          target: "RES#r1",
          at: "2026-12-20T09:00:00Z",
          detail: { shelterId: "pinecrest" },
          actor: "sub-123",
        } as never,
        {
          action: "reservation.delivered",
          target: "RES#r1",
          at: "2026-12-20T09:30:00Z",
          detail: { shelterId: "pinecrest" },
        },
      ],
      [],
      names,
    );
    expect(events.map((e) => e.message)).toEqual([
      "Delivery handed over · Pinecrest",
      "Stock reserved for a run · Pinecrest",
    ]);
    expect(JSON.stringify(events)).not.toContain("sub-123");
  });

  test("everyone else sees stock movements at the centres", () => {
    const events = toEvents(
      null,
      [
        {
          centreId: "harbor",
          item: "THERMAL_BLANKET",
          kind: "INTAKE_ACCEPTED",
          quantity: 12,
          at: "2026-12-20T08:00:00Z",
        },
        { centreId: "harbor", item: "WINTER_COAT", kind: "RELEASED", quantity: 2, at: "2026-12-20T09:00:00Z" },
      ],
      names,
    );
    expect(events.map((e) => [e.type, e.message])).toEqual([
      ["ALERT", "2 coats returned to stock after a hold expired · Harbor Road"],
      ["RESERVATION", "12 blankets added from donations · Harbor Road"],
    ]);
  });
});
