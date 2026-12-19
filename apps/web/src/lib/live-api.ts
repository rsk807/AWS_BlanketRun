import { apiFetch as realApiFetch, ApiError } from "./api-session";
import {
  toEvents,
  toIntake,
  toVehicles,
  toVolunteers,
  type ApiAuditEntry,
  type ApiIntake,
  type ApiMovement,
  type ApiReservation,
  type ApiVehicle,
  type ApiVolunteer,
  type LiveExtras,
} from "./live-world";

import type { AuthUser } from "./auth-adapter";
import type { ApiCentre, ApiShelter } from "./live-entities";
import type { GarmentSize, ItemType } from "@/types/domain";
import type { ClaimRequest, DemandChangePlan, ForecastSnapshot, NeedRecord, SupplyItem } from "@blanketrun/domain";

/**
 * Calls to the Blanket Run data API for live mode. Reads return what the
 * caller's role may see (the API applies the scope); writes resolve only once
 * the API has answered, and report its answer, never an assumed success.
 */

export interface OpsResult {
  ok: boolean;
  message: string;
}

/**
 * A claim's outcome as the pages show it. `available` is null in live mode:
 * the API refuses an oversized claim without saying how much is left.
 */
export type UiClaimResult =
  | { kind: "reserved" }
  | { kind: "duplicate" }
  | { kind: "conflict"; available: number | null }
  | { kind: "invalid"; reason: string };

let apiFetch: typeof realApiFetch = realApiFetch;
/** Test seam: route API calls to a stub. */
export function setApiFetchForTests(f: typeof realApiFetch | null) {
  apiFetch = f ?? realApiFetch;
}

const failed = (err: unknown, fallback: string): OpsResult => ({
  ok: false,
  message:
    err instanceof ApiError
      ? err.status === 0
        ? "Can't reach Blanket Run. Nothing was saved."
        : `${err.message}${err.status >= 500 ? " Nothing was saved." : ""}`
      : `${fallback} Nothing was saved.`,
});

/** Reads every page of a paged list route. */
async function allPages<T>(path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const res: Record<string, unknown> = await apiFetch(
      `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    out.push(...((res[key] as T[] | undefined) ?? []));
    cursor = typeof res.nextCursor === "string" ? res.nextCursor : null;
    if (!cursor) break;
  }
  return out;
}

/** A read that may fail on its own without failing the whole refresh. */
async function optional<T>(name: string, failures: string[], read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (err) {
    // 404 means "nothing stored yet", not a failure.
    if (err instanceof ApiError && err.status === 404) return fallback;
    failures.push(name);
    return fallback;
  }
}

export interface LiveRead {
  centres: ApiCentre[];
  shelters: ApiShelter[];
  extras: LiveExtras;
}

/** One full read of everything the dashboards show, scoped by the API to the caller. */
export async function readLiveWorld(user: AuthUser, nowMs = Date.now()): Promise<LiveRead> {
  const [c, s] = await Promise.all([
    apiFetch<{ centres: ApiCentre[] }>("/v1/centres"),
    apiFetch<{ shelters: ApiShelter[] }>("/v1/shelters"),
  ]);
  const centres = c.centres ?? [];
  const shelters = s.shelters ?? [];
  const fails: string[] = [];
  const isAdmin = user.role === "PLATFORM_ADMIN";
  const intakeCentres = isAdmin
    ? centres.map((x) => x.centreId)
    : user.role === "COLLECTION_CENTRE_MANAGER"
      ? user.centreIds
      : [];

  const [reservations, volunteers, vehicles, intake, needs, forecasts, audit, movements] = await Promise.all([
    optional(
      "reservations",
      fails,
      async () => (await apiFetch<{ reservations: ApiReservation[] }>("/v1/reservations")).reservations ?? [],
      [] as ApiReservation[],
    ),
    optional("volunteers", fails, () => allPages<ApiVolunteer>("/v1/volunteers", "volunteers"), []),
    optional("vans", fails, () => allPages<ApiVehicle>("/v1/vehicles", "vehicles"), []),
    optional(
      "donations",
      fails,
      async () =>
        (
          await Promise.all(
            intakeCentres.map(
              async (id) =>
                (await apiFetch<{ intake: ApiIntake[] }>(`/v1/centres/${encodeURIComponent(id)}/intake`)).intake ?? [],
            ),
          )
        ).flat(),
      [] as ApiIntake[],
    ),
    optional(
      "demand",
      fails,
      async () => {
        const out: Record<string, NeedRecord> = {};
        await Promise.all(
          shelters.map(async (sh) => {
            const period = sh.forecast?.periodKey;
            if (!period) return;
            try {
              const r = await apiFetch<{ need: NeedRecord }>(
                `/v1/shelters/${encodeURIComponent(sh.shelterId)}/needs/${encodeURIComponent(period)}`,
              );
              out[sh.shelterId] = r.need;
            } catch (err) {
              if (!(err instanceof ApiError && err.status === 404)) throw err;
            }
          }),
        );
        return out;
      },
      {} as Record<string, NeedRecord>,
    ),
    optional(
      "forecasts",
      fails,
      async () => {
        const out: Record<string, ForecastSnapshot> = {};
        await Promise.all(
          shelters.map(async (sh) => {
            try {
              const r = await apiFetch<{ forecast: ForecastSnapshot }>(
                `/v1/shelters/${encodeURIComponent(sh.shelterId)}/forecast`,
              );
              out[sh.shelterId] = r.forecast;
            } catch (err) {
              if (!(err instanceof ApiError && err.status === 404)) throw err;
            }
          }),
        );
        return out;
      },
      {} as Record<string, ForecastSnapshot>,
    ),
    isAdmin
      ? optional(
          "activity",
          fails,
          async () => (await apiFetch<{ events: ApiAuditEntry[] }>("/v1/audit")).events ?? [],
          [] as ApiAuditEntry[],
        )
      : Promise.resolve(null),
    isAdmin
      ? Promise.resolve([] as ApiMovement[])
      : optional(
          "activity",
          fails,
          async () =>
            (
              await Promise.all(
                centres.map(
                  async (x) =>
                    (
                      await apiFetch<{ movements: ApiMovement[] }>(
                        `/v1/centres/${encodeURIComponent(x.centreId)}/movements`,
                      )
                    ).movements ?? [],
                ),
              )
            ).flat(),
          [] as ApiMovement[],
        ),
  ]);

  const names = new Map<string, string>([
    ...centres.map((x) => [x.centreId, x.name] as const),
    ...shelters.map((x) => [x.shelterId, x.name] as const),
  ]);
  return {
    centres,
    shelters,
    extras: {
      reservations,
      volunteers: toVolunteers(volunteers, reservations),
      vehicles: toVehicles(vehicles),
      intake: toIntake(intake, nowMs),
      needs,
      forecasts,
      events: toEvents(audit, movements, names),
      failed: [...new Set(fails)],
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Writes                                                                    */
/* ------------------------------------------------------------------------ */

const enc = encodeURIComponent;

export async function claimLive(req: Omit<ClaimRequest, "volunteerId">): Promise<UiClaimResult> {
  try {
    const res = await apiFetch<{ status: number; error?: string; available?: number }>("/v1/reservations", {
      method: "POST",
      body: { ...req },
    });
    // 201 reserved, 200 an earlier identical request.
    return res.status === 200 ? { kind: "duplicate" } : { kind: "reserved" };
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      if (err.message === "INSUFFICIENT_STOCK") return { kind: "conflict", available: null };
      const reason =
        err.message === "VEHICLE_UNAVAILABLE"
          ? "That van is full or out of service."
          : err.message === "REQUEST_ID_IN_USE"
            ? "This request id was already used for a different claim. Start a new claim."
            : err.message === "BUSY_RETRY"
              ? "Many people are claiming right now. Nothing was held; try again."
              : err.message;
      return { kind: "invalid", reason };
    }
    return { kind: "invalid", reason: failed(err, "Couldn't reserve.").message };
  }
}

async function post(path: string, body: Record<string, unknown>, success: string): Promise<OpsResult> {
  try {
    await apiFetch(path, { method: "POST", body });
    return { ok: true, message: success };
  } catch (err) {
    return failed(err, "Couldn't save.");
  }
}

export const collectLive = (id: string) =>
  post(`/v1/reservations/${enc(id)}/collect`, {}, "Pickup confirmed. The stock is on its way.");
export const cancelLive = (id: string) =>
  post(`/v1/reservations/${enc(id)}/cancel`, {}, "Hold cancelled. The stock is back on the shelf.");
export const deliverLive = (id: string, pin: string) =>
  post(`/v1/reservations/${enc(id)}/deliver`, { pin }, "Handover confirmed. Delivery recorded.");

export async function addDonationLive(
  centreId: string,
  item: ItemType,
  quantity: number,
  donorRef: string,
  intakeId: string,
): Promise<OpsResult> {
  try {
    const res = await apiFetch<{ duplicate?: boolean }>(`/v1/centres/${enc(centreId)}/donations`, {
      method: "POST",
      body: { intakeId, item, quantity, donorRef },
    });
    return {
      ok: true,
      message: res.duplicate
        ? "Already recorded. Nothing new was added."
        : "Donation recorded. It goes on the shelf after the quality check.",
    };
  } catch (err) {
    return failed(err, "Couldn't record the donation.");
  }
}

export const processIntakeLive = (
  centreId: string,
  intakeId: string,
  accepted: number,
  rejected: number,
  size: GarmentSize,
  reasons: string[],
) =>
  post(
    `/v1/centres/${enc(centreId)}/intake/${enc(intakeId)}/process`,
    { accepted, rejected, size, reasons },
    `Checked: ${accepted} accepted${rejected ? `, ${rejected} rejected` : ""}. Accepted items are now available.`,
  );

export async function decideNeedLive(
  shelterId: string,
  periodKey: string,
  item: SupplyItem,
  decision: { kind: "accept" } | { kind: "reject"; note?: string } | { kind: "edit"; quantity: number; note?: string },
  expectedRevision: number,
): Promise<OpsResult> {
  const words = { accept: "Accepted", reject: "Rejected", edit: "Updated" } as const;
  return post(
    `/v1/shelters/${enc(shelterId)}/needs/${enc(periodKey)}/decision`,
    { item, expectedRevision, ...decision },
    `${words[decision.kind]}. The change is saved.`,
  );
}

export async function updateCountsLive(
  shelterId: string,
  occupancy: number,
  stock: { BLANKET: number; JACKET: number },
  expectedVersion: number,
): Promise<OpsResult> {
  try {
    await apiFetch(`/v1/shelters/${enc(shelterId)}/counts`, {
      method: "PUT",
      body: { occupancy, stock, expectedVersion },
    });
    return { ok: true, message: "Counts saved. Tonight's suggestion was recalculated." };
  } catch (err) {
    return failed(err, "Couldn't save the counts.");
  }
}

export async function changePlanLive(
  shelterId: string,
  periodKey: string,
  item: SupplyItem,
  newApproved: number,
): Promise<DemandChangePlan | null> {
  try {
    const res = await apiFetch<{ plan: DemandChangePlan }>(
      `/v1/shelters/${enc(shelterId)}/needs/${enc(periodKey)}/change-plan`,
      { method: "POST", body: { item, newApproved } },
    );
    return res.plan;
  } catch {
    return null;
  }
}

export const confirmRouteChangeLive = (shelterId: string, plan: DemandChangePlan) =>
  post(
    "/v1/route-changes",
    {
      shelterId,
      holdAdjustments: plan.holdAdjustments.map((h) => ({ reservationId: h.reservationId, toQuantity: h.toQuantity })),
      diversions: plan.diversions,
    },
    "Route change confirmed. Holds were reduced; stock on the road waits for the volunteer to acknowledge.",
  );

export async function setHandoverPinLive(shelterId: string, pin: string): Promise<OpsResult> {
  if (!/^\d{4,8}$/.test(pin)) return { ok: false, message: "Use a 4–8 digit PIN. Nothing was saved." };
  try {
    await apiFetch(`/v1/shelters/${enc(shelterId)}/pin`, { method: "PUT", body: { pin } });
    return { ok: true, message: "Handover PIN saved." };
  } catch (err) {
    return failed(err, "Couldn't save the PIN.");
  }
}
