import { QueryCommand } from "@aws-sdk/lib-dynamodb";

import { reservationsForVolunteer } from "../reservations/dynamo-reservations";

import type { Doc } from "../store/dynamo";
import type { UserStatus } from "../store/users";
import type { Reservation } from "@blanketrun/domain";

/**
 * Volunteers as the operations views need them: a stable id, a display name
 * (first name and last initial), their account status and what they are
 * carrying now. Email, full name and phone never leave this module.
 */
export interface VolunteerView {
  volunteerId: string;
  displayName: string;
  status: UserStatus;
  activeAssignments: {
    requestId: string;
    status: "HELD" | "COLLECTED";
    centreId: string;
    shelterId: string;
    item: string;
    quantity: number;
    vehicleId: string | null;
  }[];
}

export function displayName(full: string): string {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Volunteer";
  const first = words[0]!.slice(0, 40);
  return words.length > 1 ? `${first} ${words.at(-1)!.charAt(0).toUpperCase()}.` : first;
}

export function assignmentsOf(reservations: Reservation[]): VolunteerView["activeAssignments"] {
  return reservations
    .filter((r): r is Reservation & { status: "HELD" | "COLLECTED" } => r.status === "HELD" || r.status === "COLLECTED")
    .map((r) => ({
      requestId: r.requestId,
      status: r.status,
      centreId: r.centreId,
      shelterId: r.shelterId,
      item: r.item,
      quantity: r.quantity,
      vehicleId: r.vehicleId ?? null,
    }));
}

/**
 * One page of volunteers from the user index (gsi1: USERS / VOLUNTEER#<email>).
 * `statuses` limits which accounts are shown; the caller decides by role.
 */
export async function listVolunteers(
  doc: Doc,
  table: string,
  opts: { limit: number; startKey?: Record<string, string>; statuses: ReadonlySet<UserStatus> },
): Promise<{ volunteers: VolunteerView[]; next?: Record<string, unknown> }> {
  const res = await doc.send(
    new QueryCommand({
      TableName: table,
      IndexName: "gsi1",
      KeyConditionExpression: "gsi1pk = :pk AND begins_with(gsi1sk, :role)",
      ExpressionAttributeValues: { ":pk": "USERS", ":role": "VOLUNTEER#" },
      Limit: opts.limit,
      ExclusiveStartKey: opts.startKey,
    }),
  );
  const rows = (res.Items ?? []).filter((i) => opts.statuses.has(i.status as UserStatus));
  const volunteers = await Promise.all(
    rows.map(async (i) => ({
      volunteerId: String(i.sub),
      displayName: displayName(String(i.name ?? "")),
      status: i.status as UserStatus,
      activeAssignments: assignmentsOf(await reservationsForVolunteer(doc, table, String(i.sub))),
    })),
  );
  return { volunteers, next: res.LastEvaluatedKey };
}
