import { describe, expect, test } from "bun:test";

import {
  actorName,
  auditAction,
  auditDayBounds,
  detailLines,
  inCategory,
  placesChange,
  targetName,
  type AuditEntry,
  type AuditNames,
} from "./admin-format";

const names: AuditNames = {
  people: new Map([["0133fdea-3041-7037-4228-fb0bb3de3014", "Asha Rao"]]),
  centres: new Map([["harbor", "Harbor Centre"]]),
  shelters: new Map([
    ["pinecrest", "Pinecrest"],
    ["cedarvale", "Cedarvale"],
  ]),
  vans: new Map([["van-1", "Van 1"]]),
};
const entry = (action: string, detail: Record<string, unknown> = {}, target = "USER#x"): AuditEntry => ({
  at: "2026-12-20T10:00:00.000Z",
  action,
  actor: "0133fdea-3041-7037-4228-fb0bb3de3014",
  target,
  detail,
});

describe("place edits", () => {
  test("lists what is added and removed", () => {
    expect(placesChange(["a", "b"], ["b", "c"])).toEqual({ added: ["c"], removed: ["a"] });
    expect(placesChange(["a"], ["a"])).toEqual({ added: [], removed: [] });
  });
});

describe("audit page", () => {
  test("the date range is today back 400 days, in UTC", () => {
    expect(auditDayBounds(Date.UTC(2026, 11, 20, 23, 30))).toEqual({ min: "2025-11-15", max: "2026-12-20" });
  });

  test("actions read as plain words and filter by category", () => {
    expect(auditAction("vehicle.status")).toEqual({ label: "Changed a van's status", category: "vans" });
    expect(auditAction("reservation.something_new").category).toBe("reservations");
    expect(inCategory(entry("donation.record"), "stock")).toBe(true);
    expect(inCategory(entry("donation.record"), "vans")).toBe(false);
    expect(inCategory(entry("donation.record"), "all")).toBe(true);
  });

  test("people and places are named when known, never shown as raw ids or emails", () => {
    expect(actorName("0133fdea-3041-7037-4228-fb0bb3de3014", names)).toBe("Asha Rao");
    expect(actorName("9999aaaa-3041-7037-4228-fb0bb3de3014", names)).toBe("Former or unknown account");
    expect(actorName("release-expired-holds", names)).toBe("Scheduled job");
    expect(targetName("SHELTER#pinecrest", names)).toBe("Pinecrest");
    expect(targetName("VEHICLE#van-1", names)).toBe("Van 1");
    expect(targetName("USER#9999aaaa-x", names)).toBe("Account");
    expect(targetName("RES#r-1", names)).toBe("Reservation r-1");
  });

  test("an account change shows status and places before and after", () => {
    expect(
      detailLines(
        entry("user.update", {
          status: null,
          fromStatus: "ACTIVE",
          shelterIds: ["pinecrest", "cedarvale"],
          fromShelterIds: ["pinecrest"],
          centreIds: [],
          fromCentreIds: [],
        }),
        names,
      ),
    ).toEqual(["Shelters: Pinecrest → Pinecrest, Cedarvale"]);
    expect(
      detailLines(entry("user.update", { status: "SUSPENDED", fromStatus: "ACTIVE", shelterIds: null }), names),
    ).toEqual(["Status: active → suspended"]);
  });

  test("a van change says the new status", () => {
    expect(detailLines(entry("vehicle.status", { status: "OUT_OF_SERVICE" }, "VEHICLE#van-1"), names)).toEqual([
      "Now out of service",
    ]);
  });

  test("anything that looks like an email, hash, token or PIN is never shown", () => {
    const lines = detailLines(
      entry("shelter.counts", {
        occupancy: 12,
        email: "a@b.org",
        pinHash: "$2b$x",
        token: "abc",
        pin: "1234",
        note: "x@y.z",
      }),
      names,
    );
    expect(lines).toEqual(["occupancy: 12"]);
  });
});
