import { PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  SUPPLY_ITEMS,
  INVENTORY_ITEM_FOR_SUPPLY,
  NeedDecisionError,
  computeSupplyGap,
  decideNeed,
  forecastCacheKey,
  haversineKm,
  isValidLatLng,
  outstandingForItem,
  planDemandChange,
  runShelterEngine,
  supplyItemFor,
  tonightPeriod,
  validatePolicy,
  type DemandPolicy,
  type NeedDecision,
  type NeedRecord,
  type Reservation,
  type SupplyItem,
} from "@blanketrun/domain";
import { randomUUID } from "node:crypto";

import { AuthError, type IdentityProvider } from "../auth/cognito";
import { publicUser } from "../auth/routes";
import {
  VEHICLE_STATUSES,
  createVehicle,
  getVehicle,
  listVehicles,
  setVehicleStatus,
  type VehicleStatus,
} from "../fleet/vehicles";
import {
  centreStock,
  getCentre,
  isDonationItem,
  isGarmentSize,
  listCentres,
  listIntake,
  processIntake,
  createCentre,
  recordDonation,
} from "../inventory/intake";
import { errorName, log } from "../log";
import { assignmentsOf, displayName, listVolunteers } from "../people/volunteers";
import {
  activeAllocations,
  claim,
  collect,
  deliver,
  getReservation,
  reduceHeldReservation,
  release,
  reservationsForVolunteer,
  reservationsForVolunteerPage,
  activeAllocationsPage,
} from "../reservations/dynamo-reservations";
import { hashPin } from "../security/pin";
import { loadPolicy, savePolicy } from "../store/policy";
import { listAudit, listMovements, writeAudit } from "../store/records";
import { keys, type NeedRepo, type ShelterProfile, type ShelterRepo } from "../store/types";
import { GROUP_FOR_ROLE, isRole, type Caller, type Role } from "./auth";
import { decodeCursor, encodeCursor, pageLimit } from "./paging";
import { can } from "./permissions";

import type { ForecastStore } from "../forecast/open-meteo";
import type { Doc } from "../store/dynamo";
import type { RequestRepo, UserRepo } from "../store/users";

export interface HttpDeps {
  doc: Doc;
  table: string;
  shelters: ShelterRepo;
  needs: NeedRepo;
  forecasts: ForecastStore;
  users: UserRepo;
  requests: RequestRepo;
  idp: IdentityProvider;
  nowMs: () => number;
  /** AppSync Events endpoints the browser subscribes to; null when not configured. */
  realtime?: { httpHost: string; realtimeHost: string } | null;
}

export interface HttpResult {
  status: number;
  body: unknown;
}

const ok = (body: unknown, status = 200): HttpResult => ({ status, body });
const fail = (status: number, error: string): HttpResult => ({ status, body: { error } });
const FORBIDDEN = (what: string) => fail(403, `You don't have permission to ${what}.`);

const isInt = (v: unknown, min = 0, max = 100_000): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const isSupply = (v: unknown): v is SupplyItem => typeof v === "string" && (SUPPLY_ITEMS as string[]).includes(v);
const isPeriod = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isEmail = (v: unknown): v is string =>
  typeof v === "string" && /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/.test(v);
const idList = (v: unknown): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.length <= 20 && v.every(isId) ? [...new Set(v)] : null;
const iso = (ms: number) => new Date(ms).toISOString();

/** Recalculates one shelter from its stored forecast (no external call on a user request). */
async function recalculate(deps: HttpDeps, shelterId: string) {
  const profile = await deps.shelters.get(shelterId);
  if (!profile || profile.latitude === null || profile.longitude === null) return null;
  const snapshot = await deps.forecasts.get(forecastCacheKey(profile.latitude, profile.longitude));
  if (!snapshot) return null;
  const policy = await loadPolicy(deps.doc, deps.table);
  const now = deps.nowMs();
  const night = tonightPeriod(snapshot, now, policy);
  if (!night) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const previous = await deps.needs.get(shelterId, night.periodKey);
    const result = runShelterEngine({
      shelterId,
      occupancy: profile.occupancy,
      existing: profile.stock,
      inbound: profile.inbound,
      snapshot,
      previous,
      nowMs: now,
      policy,
    });
    if (result.kind === "skipped" || result.kind === "unchanged") return result;
    const written =
      result.kind === "created"
        ? (await deps.needs.create(result.record)) === "ok"
        : (await deps.needs.replace(result.record, previous!.revision)) === "ok";
    if (written) return result;
  }
  return null;
}

/**
 * A shelter as the API returns it, with tonight's demand when the hourly run
 * has produced one. `capacity` and `district` are null when never recorded:
 * nothing is invented.
 */
/**
 * User lists page through an index whose sort key holds the email, so their
 * cursor carries only the last user's id (already in the page) and the key is
 * rebuilt from the stored profile here.
 */
/** Cursor for the cross-shelter reservation list: shelter id plus the position inside it. */
function encodeAllocationCursor(shelterId: string, key: Record<string, string> | undefined): string {
  return Buffer.from(JSON.stringify({ s: shelterId, ...(key ? { k: key.sk } : {}) })).toString("base64url");
}

function allocationCursor(
  raw: string | undefined,
): { shelterId: string; key?: Record<string, string> } | undefined | "invalid" {
  if (raw === undefined || raw === "") return undefined;
  if (raw.length > 400) return "invalid";
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { s?: unknown; k?: unknown };
    if (!isId(c.s)) return "invalid";
    if (c.k === undefined) return { shelterId: c.s };
    if (typeof c.k !== "string" || !/^ALLOC#[A-Za-z0-9_-]{1,64}$/.test(c.k)) return "invalid";
    return { shelterId: c.s, key: { pk: `SHELTER#${c.s}`, sk: c.k } };
  } catch {
    return "invalid";
  }
}

/** Audit entries are kept 400 days (store/records.ts); older days are simply empty. */
const AUDIT_DAYS = 400;

async function auditPage(deps: HttpDeps, day: string, query: Record<string, string | undefined>, nowMs: number) {
  const dayMs = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(dayMs) || new Date(dayMs).toISOString().slice(0, 10) !== day) return fail(400, "Invalid date.");
  const today = Date.parse(`${iso(nowMs).slice(0, 10)}T00:00:00.000Z`);
  if (dayMs > today) return fail(400, "That date is in the future.");
  if (dayMs < today - AUDIT_DAYS * 86_400_000) return fail(400, `Audit entries are kept for ${AUDIT_DAYS} days.`);
  const limit = pageLimit(query.limit);
  const cursor = decodeCursor(query.cursor, { pk: `AUDIT#${day}` });
  if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
  const page = await listAudit(deps.doc, deps.table, day, limit, cursor);
  // Only the entry itself: no table keys, TTL or record type.
  const events = page.events.map((e) => ({
    at: e.at,
    action: e.action,
    actor: e.actor,
    target: e.target,
    ref: e.ref,
    detail: e.detail ?? {},
  }));
  return ok({ day, events, nextCursor: encodeCursor(page.next) });
}

function userCursor(next: Record<string, unknown> | undefined): string | null {
  const sub = typeof next?.pk === "string" ? next.pk.replace(/^USER#/, "") : "";
  return sub ? Buffer.from(JSON.stringify({ after: sub })).toString("base64url") : null;
}

async function userCursorKey(
  deps: HttpDeps,
  raw: string | undefined,
  role?: Role,
): Promise<Record<string, string> | undefined | "invalid"> {
  if (raw === undefined || raw === "") return undefined;
  if (raw.length > 200) return "invalid";
  let after: unknown;
  try {
    after = (JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { after?: unknown }).after;
  } catch {
    return "invalid";
  }
  if (typeof after !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(after)) return "invalid";
  const user = await deps.users.get(after);
  if (!user || (role && user.role !== role)) return "invalid";
  return { gsi1pk: "USERS", gsi1sk: `${user.role}#${user.email}`, pk: `USER#${user.sub}`, sk: "PROFILE" };
}

async function shelterView(deps: HttpDeps, s: ShelterProfile) {
  const need = s.forecast?.periodKey ? await deps.needs.get(s.shelterId, s.forecast.periodKey) : null;
  return {
    ...s,
    demand: need
      ? {
          periodKey: need.periodKey,
          revision: need.revision,
          urgency: need.urgency,
          bandLabel: need.bandLabel,
          items: Object.fromEntries(
            SUPPLY_ITEMS.map((item) => {
              const it = need.items[item];
              const out = outstandingForItem(it);
              return [
                item,
                {
                  required: it.required,
                  suggested: it.suggested,
                  approved: it.approved,
                  status: it.status,
                  outstandingApproved: out.approved,
                  pendingReview: out.pending,
                },
              ];
            }),
          ),
        }
      : null,
  };
}

/** Global demand against supply, from the same domain function the web app uses. */
async function summary(deps: HttpDeps) {
  const shelters = await deps.shelters.list();
  const needs = (
    await Promise.all(
      shelters.map(async (s) => (s.forecast?.periodKey ? deps.needs.get(s.shelterId, s.forecast.periodKey) : null)),
    )
  ).filter((n): n is NeedRecord => !!n);
  const centres = await listCentres(deps.doc, deps.table);
  const stock = await Promise.all(
    centres.map(async (c) => {
      const lines = await centreStock(deps.doc, deps.table, c.centreId);
      const pick = (item: SupplyItem, k: "available" | "held") =>
        lines.find((l) => l.item === INVENTORY_ITEM_FOR_SUPPLY[item])?.[k] ?? 0;
      return {
        centreId: c.centreId,
        available: { BLANKET: pick("BLANKET", "available"), JACKET: pick("JACKET", "available") },
        held: { BLANKET: pick("BLANKET", "held"), JACKET: pick("JACKET", "held") },
      };
    }),
  );
  const inbound = shelters.flatMap((s) =>
    SUPPLY_ITEMS.map((item) => ({ shelterId: s.shelterId, item, quantity: s.inbound[item] })),
  );
  const critical = needs.filter((n) => n.urgency === "CRITICAL").map((n) => n.shelterId);
  return {
    gap: computeSupplyGap(needs, stock, inbound),
    shelters: shelters.length,
    sheltersWithForecast: needs.length,
    centres: centres.filter((c) => c.active).length,
    criticalShelters: critical,
    forecastTimes: shelters.map((s) => ({ shelterId: s.shelterId, retrievedAt: s.forecast?.retrievedAt ?? null })),
  };
}

/**
 * Routes for the data API. API Gateway's JWT authorizer has verified the
 * token; `caller` comes from the DynamoDB user record (see auth.ts). Every
 * route checks the permission matrix before touching data, with resource ids
 * taken from the path or the stored record, never from the caller's claims.
 */
export async function route(
  deps: HttpDeps,
  caller: Caller,
  method: string,
  path: string,
  body: Record<string, unknown>,
  query: Record<string, string | undefined> = {},
): Promise<HttpResult> {
  const parts = path.replace(/^\/+|\/+$/g, "").split("/");
  if (parts[0] !== "v1") return fail(404, "Not found");
  const [, a, b, c, d, e] = parts;
  const now = deps.nowMs();

  // ---------------------------------------------------------------- me / summary
  if (method === "GET" && a === "me" && !b) {
    const user = await deps.users.get(caller.sub);
    return user ? ok({ user: publicUser(user) }) : fail(404, "No profile.");
  }
  if (method === "GET" && a === "summary" && !b) {
    return ok(await summary(deps));
  }

  // ---------------------------------------------------------------- shelters
  if (method === "GET" && a === "shelters" && !b) {
    const shelters = await deps.shelters.list();
    return ok({ shelters: await Promise.all(shelters.map((s) => shelterView(deps, s))) });
  }

  // PUT /v1/shelters/{id}/profile  { capacity?: number|null, district?, active?, expectedVersion }
  if (method === "PUT" && a === "shelters" && isId(b) && c === "profile" && !d) {
    if (!can(caller, "shelter.manage", { shelterId: b })) return FORBIDDEN("update this shelter");
    if (!isInt(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) return fail(400, "expectedVersion is required.");
    const patch: { capacity?: number | null; district?: string; active?: boolean } = {};
    if (body.capacity !== undefined) {
      if (body.capacity !== null && !isInt(body.capacity, 1, 5000)) {
        return fail(400, "capacity must be a whole number from 1 to 5000, or null if unknown.");
      }
      patch.capacity = body.capacity;
    }
    if (body.district !== undefined) {
      if (typeof body.district !== "string" || body.district.trim().length > 80) return fail(400, "Invalid district.");
      patch.district = body.district.trim();
    }
    if (body.active !== undefined) {
      if (typeof body.active !== "boolean") return fail(400, "active must be true or false.");
      patch.active = body.active;
    }
    if (Object.keys(patch).length === 0) return fail(400, "Nothing to change.");
    if (!(await deps.shelters.updateProfile(b, patch, body.expectedVersion, iso(now)))) {
      return fail(409, "The shelter was updated by someone else, or does not exist. Reload and try again.");
    }
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "shelter.profile",
      target: `SHELTER#${b}`,
      ref: randomUUID(),
      nowMs: now,
      detail: { ...patch },
    });
    const updated = await deps.shelters.get(b);
    return ok({ shelter: updated ? await shelterView(deps, updated) : null });
  }

  // POST /v1/shelters  (admin registers a shelter)
  if (method === "POST" && a === "shelters" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("register shelters");
    const lat = body.latitude;
    const lng = body.longitude;
    if (!isId(body.shelterId) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) {
      return fail(400, "shelterId and name are required.");
    }
    if (typeof lat !== "number" || typeof lng !== "number" || !isValidLatLng({ lat, lng })) {
      return fail(400, "A valid latitude and longitude are required: demand is calculated from them.");
    }
    if (!isInt(body.occupancy, 0, 5000)) return fail(400, "occupancy must be a whole number.");
    if (body.capacity !== undefined && body.capacity !== null && !isInt(body.capacity, 1, 5000)) {
      return fail(400, "capacity must be a whole number from 1 to 5000, or left out if unknown.");
    }
    const created = await deps.shelters.create(
      {
        shelterId: body.shelterId,
        name: body.name.trim(),
        district: typeof body.district === "string" ? body.district.slice(0, 80) : "",
        latitude: lat,
        longitude: lng,
        occupancy: body.occupancy,
        capacity: isInt(body.capacity, 1, 5000) ? body.capacity : null,
      },
      iso(now),
    );
    if (created === "exists") return fail(409, "A shelter with that id already exists.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "shelter.register",
      target: `SHELTER#${body.shelterId}`,
      ref: randomUUID(),
      nowMs: now,
    });
    return ok({ shelterId: body.shelterId }, 201);
  }

  // GET /v1/shelters/{id}/forecast: the hourly forecast the cold-wave run
  // stored for this shelter's location (never fetched on a user request).
  // 404 when the shelter has no location or nothing is stored yet.
  if (method === "GET" && a === "shelters" && isId(b) && c === "forecast" && !d) {
    const profile = await deps.shelters.get(b);
    if (!profile) return fail(404, "Unknown shelter.");
    if (profile.latitude === null || profile.longitude === null) return fail(404, "This shelter has no location.");
    const snapshot = await deps.forecasts.get(forecastCacheKey(profile.latitude, profile.longitude));
    return snapshot ? ok({ forecast: snapshot }) : fail(404, "No forecast stored for this shelter yet.");
  }

  // GET /v1/shelters/{id}/needs/{period}
  if (method === "GET" && a === "shelters" && isId(b) && c === "needs" && isPeriod(d) && !e) {
    const record = await deps.needs.get(b, d);
    return record ? ok({ need: record }) : fail(404, "No suggestion for that night yet.");
  }

  // PUT /v1/shelters/{id}/counts  { occupancy, stock: { BLANKET, JACKET }, expectedVersion }
  if (method === "PUT" && a === "shelters" && isId(b) && c === "counts" && !d) {
    if (!can(caller, "shelter.manage", { shelterId: b })) return FORBIDDEN("update this shelter");
    const stock = body.stock as Record<string, unknown> | undefined;
    if (!isInt(body.occupancy, 0, 5000) || !stock || !isInt(stock.BLANKET) || !isInt(stock.JACKET)) {
      return fail(400, "occupancy and stock.BLANKET / stock.JACKET must be whole numbers.");
    }
    if (!isInt(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) return fail(400, "expectedVersion is required.");
    const updated = await deps.shelters.updateCounts(
      b,
      { occupancy: body.occupancy, stock: { BLANKET: stock.BLANKET, JACKET: stock.JACKET } },
      body.expectedVersion,
      iso(now),
    );
    if (!updated) return fail(409, "The shelter was updated by someone else. Reload and try again.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "shelter.counts",
      target: `SHELTER#${b}`,
      ref: randomUUID(),
      nowMs: now,
      detail: { occupancy: body.occupancy, blankets: stock.BLANKET, jackets: stock.JACKET },
    });
    return ok({ recalculation: await recalculate(deps, b) });
  }

  // PUT /v1/shelters/{id}/pin  { pin }  (the code volunteers enter at handover)
  if (method === "PUT" && a === "shelters" && isId(b) && c === "pin" && !d) {
    if (!can(caller, "shelter.manage", { shelterId: b })) return FORBIDDEN("set this shelter's handover PIN");
    if (typeof body.pin !== "string" || !/^\d{4,8}$/.test(body.pin)) return fail(400, "Use a 4–8 digit PIN.");
    if (!(await deps.shelters.setPinHash(b, await hashPin(body.pin)))) return fail(404, "Unknown shelter.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "shelter.pin_set",
      target: `SHELTER#${b}`,
      ref: randomUUID(),
      nowMs: now,
    });
    return ok({ ok: true });
  }

  // POST /v1/shelters/{id}/needs/{period}/decision  { item, kind, quantity?, note?, expectedRevision }
  if (method === "POST" && a === "shelters" && isId(b) && c === "needs" && isPeriod(d) && e === "decision") {
    if (!can(caller, "shelter.manage", { shelterId: b })) return FORBIDDEN("decide this shelter's demand");
    if (!isSupply(body.item)) return fail(400, "item must be BLANKET or JACKET.");
    if (!isInt(body.expectedRevision, 1, Number.MAX_SAFE_INTEGER)) return fail(400, "expectedRevision is required.");
    const kind = body.kind;
    const note = typeof body.note === "string" ? body.note.slice(0, 280) : undefined;
    let decision: NeedDecision;
    if (kind === "accept") decision = { kind };
    else if (kind === "reject") decision = { kind, note };
    else if (kind === "edit" && isInt(body.quantity)) decision = { kind, quantity: body.quantity, note };
    else return fail(400, "kind must be accept, reject, or edit with a quantity.");

    const record = await deps.needs.get(b, d);
    if (!record) return fail(404, "No suggestion for that night.");
    if (record.revision !== body.expectedRevision) {
      return fail(409, "The suggestion changed since you loaded it. Review the new numbers.");
    }
    try {
      const next = decideNeed(record, body.item, decision, caller.sub, iso(now));
      if ((await deps.needs.replace(next, record.revision)) !== "ok") {
        return fail(409, "The suggestion changed since you loaded it. Review the new numbers.");
      }
      await writeAudit(deps.doc, deps.table, {
        actor: caller.sub,
        action: `need.${kind}`,
        target: `SHELTER#${b}`,
        ref: `${d}-${body.item}-${next.revision}`,
        nowMs: now,
        // What was decided, not what was typed: an accept approves the suggestion.
        detail: {
          item: body.item,
          approved: next.items[body.item].approved,
          previous: record.items[body.item].approved,
          suggested: record.items[body.item].suggested,
        },
      });
      return ok({ need: next });
    } catch (err) {
      if (err instanceof NeedDecisionError) return fail(400, err.message);
      throw err;
    }
  }

  // POST /v1/shelters/{id}/needs/{period}/change-plan  { item, newApproved }
  // Read-only: proposes what to do with stock already allocated to the shelter.
  if (method === "POST" && a === "shelters" && isId(b) && c === "needs" && isPeriod(d) && e === "change-plan") {
    if (!can(caller, "shelter.manage", { shelterId: b })) return FORBIDDEN("plan changes for this shelter");
    if (!isSupply(body.item) || !isInt(body.newApproved)) return fail(400, "item and newApproved are required.");
    const record = await deps.needs.get(b, d);
    if (!record) return fail(404, "No suggestion for that night.");
    const item = body.item;
    const allocations = (await activeAllocations(deps.doc, deps.table, b)).filter(
      (r) => supplyItemFor(r.item) === item,
    );
    const origin = await deps.shelters.get(b);
    const others = (await deps.shelters.list()).filter((s) => s.shelterId !== b);
    const candidates = await Promise.all(
      others.map(async (s) => {
        const n = await deps.needs.get(s.shelterId, d);
        const out = n ? outstandingForItem(n.items[item]) : { approved: 0, pending: 0 };
        const from = { lat: origin?.latitude, lng: origin?.longitude };
        const to = { lat: s.latitude, lng: s.longitude };
        return {
          shelterId: s.shelterId,
          name: s.name,
          // Only approved demand is a valid diversion target.
          uncovered: Math.max(0, out.approved - s.inbound[item]),
          distanceKm: isValidLatLng(from) && isValidLatLng(to) ? Math.round(haversineKm(from, to) * 10) / 10 : 999,
        };
      }),
    );
    const delivered = record.items[item].deliveredAgainstApproval;
    const plan = planDemandChange({
      shelterId: b,
      item: allocations[0]?.item ?? item,
      previousOutstanding: outstandingForItem(record.items[item]).approved,
      newOutstanding: Math.max(0, body.newApproved - delivered),
      allocations,
      candidates,
    });
    return ok({ plan, distancesAreStraightLine: true });
  }

  // POST /v1/route-changes  { shelterId, holdAdjustments, diversions }  (an authorized person confirms a plan)
  if (method === "POST" && a === "route-changes" && !b) {
    if (!isId(body.shelterId) || !Array.isArray(body.holdAdjustments)) return fail(400, "Invalid plan.");
    if (!can(caller, "route.confirm", { shelterId: body.shelterId })) return FORBIDDEN("confirm this route change");
    const results: { reservationId: string; result: string }[] = [];
    for (const adj of body.holdAdjustments as { reservationId: unknown; toQuantity: unknown }[]) {
      if (!isId(adj.reservationId) || !isInt(adj.toQuantity)) return fail(400, "Invalid hold adjustment.");
      const r = await getReservation(deps.doc, deps.table, adj.reservationId);
      // Only holds for the shelter this plan is about.
      if (!r || r.shelterId !== body.shelterId) {
        results.push({ reservationId: adj.reservationId, result: "missing" });
        continue;
      }
      results.push({
        reservationId: r.requestId,
        result: await reduceHeldReservation(deps.doc, deps.table, r, adj.toQuantity, caller.sub, now),
      });
    }
    // Stock already on the road is not re-pointed here: the proposal waits for
    // the assigned volunteer to acknowledge it before their route changes.
    const id = `${body.shelterId}-${now}`;
    await deps.doc.send(
      new PutCommand({
        TableName: deps.table,
        Item: {
          ...keys.routeChange(id),
          shelterId: body.shelterId,
          diversions: Array.isArray(body.diversions) ? body.diversions.slice(0, 20) : [],
          status: "AWAITING_VOLUNTEER",
          confirmedBy: caller.sub,
          confirmedAt: iso(now),
        },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "route_change.confirm",
      target: `SHELTER#${body.shelterId}`,
      ref: id,
      nowMs: now,
    });
    return ok({ routeChangeId: id, holdAdjustments: results }, 201);
  }

  // ---------------------------------------------------------------- centres, donations, intake
  if (method === "GET" && a === "centres" && !b) {
    const centres = await listCentres(deps.doc, deps.table);
    const withStock = await Promise.all(
      centres.map(async (x) => ({ ...x, stock: await centreStock(deps.doc, deps.table, x.centreId) })),
    );
    return ok({ centres: withStock });
  }

  // POST /v1/centres  (admin registers a centre)
  if (method === "POST" && a === "centres" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("register collection centres");
    const lat = body.latitude;
    const lng = body.longitude;
    if (!isId(body.centreId) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) {
      return fail(400, "centreId and name are required.");
    }
    const hasLocation = typeof lat === "number" && typeof lng === "number" && isValidLatLng({ lat, lng });
    if ((lat !== undefined || lng !== undefined) && !hasLocation) return fail(400, "Invalid latitude or longitude.");
    const created = await createCentre(deps.doc, deps.table, {
      centreId: body.centreId,
      name: body.name.trim(),
      latitude: hasLocation ? lat : null,
      longitude: hasLocation ? lng : null,
      active: true,
    });
    if (created === "exists") return fail(409, "A centre with that id already exists.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "centre.register",
      target: `CENTRE#${body.centreId}`,
      ref: randomUUID(),
      nowMs: now,
    });
    return ok({ centreId: body.centreId }, 201);
  }

  if (method === "GET" && a === "centres" && isId(b) && c === "movements" && !d) {
    const limit = pageLimit(query.limit);
    const cursor = decodeCursor(query.cursor, { pk: `CENTRE#${b}` });
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await listMovements(deps.doc, deps.table, b, limit, cursor);
    return ok({ movements: page.movements, nextCursor: encodeCursor(page.next) });
  }

  // Intake batches carry a free-text donor reference, so only that centre's staff see them.
  if (method === "GET" && a === "centres" && isId(b) && c === "intake" && !d) {
    if (!can(caller, "centre.manage", { centreId: b })) return FORBIDDEN("see this centre's intake");
    const limit = pageLimit(query.limit);
    const cursor = decodeCursor(query.cursor, { pk: `CENTRE#${b}` });
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await listIntake(deps.doc, deps.table, b, limit, cursor);
    return ok({ intake: page.intake, nextCursor: encodeCursor(page.next) });
  }

  // POST /v1/centres/{id}/donations  { intakeId, item, quantity, donorRef? }
  if (method === "POST" && a === "centres" && isId(b) && c === "donations" && !d) {
    if (!can(caller, "centre.manage", { centreId: b })) return FORBIDDEN("record donations at this centre");
    if (!isId(body.intakeId)) return fail(400, "intakeId is required (a new id per donation; reuse it to retry).");
    if (!isDonationItem(body.item)) return fail(400, "item must be THERMAL_BLANKET, WINTER_COAT or SLEEPING_BAG.");
    const res = await recordDonation(
      deps.doc,
      deps.table,
      {
        centreId: b,
        intakeId: body.intakeId,
        item: body.item,
        quantity: Number(body.quantity),
        donorRef: typeof body.donorRef === "string" ? body.donorRef : "",
        actor: caller.sub,
      },
      now,
    );
    return { status: res.status, body: res };
  }

  // POST /v1/centres/{id}/intake/{intakeId}/process  { accepted, rejected, reasons? }
  if (method === "POST" && a === "centres" && isId(b) && c === "intake" && isId(d) && e === "process") {
    if (!can(caller, "centre.manage", { centreId: b })) return FORBIDDEN("process intake at this centre");
    const reasons = Array.isArray(body.reasons) ? body.reasons.filter((x): x is string => typeof x === "string") : [];
    if (body.size !== undefined && !isGarmentSize(body.size)) return fail(400, "size must be ADULT, CHILD or MIXED.");
    const res = await processIntake(
      deps.doc,
      deps.table,
      {
        centreId: b,
        intakeId: d,
        accepted: Number(body.accepted),
        rejected: Number(body.rejected),
        reasons,
        size: body.size,
        actor: caller.sub,
      },
      now,
    );
    return { status: res.status, body: res };
  }

  // ---------------------------------------------------------------- reservations and deliveries
  if (method === "GET" && a === "reservations" && b === "mine" && !c) {
    const limit = pageLimit(query.limit);
    const cursor = decodeCursor(query.cursor, { pk: `VOLRES#${caller.sub}` });
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await reservationsForVolunteerPage(deps.doc, deps.table, caller.sub, limit, cursor);
    return ok({ reservations: page.reservations, nextCursor: encodeCursor(page.next) });
  }

  // GET /v1/reservations: active (HELD or COLLECTED) reservations the caller
  // may see. Volunteers: their own. Shelter managers: allocated to their
  // shelters. Centre managers: at their centres. Admins and viewers: all.
  // Read from the per-shelter allocation pointers, which hold exactly the
  // active set (release and delivery delete them). Volunteers appear by
  // display name only.
  // Paged (?limit=&cursor=): the cursor names the shelter reached and the
  // position inside it, and shelters are walked in id order, so it is stable.
  if (method === "GET" && a === "reservations" && !b) {
    const limit = pageLimit(query.limit);
    if (limit === "invalid") return fail(400, "Invalid limit or cursor.");
    let active: Reservation[];
    let nextCursor: string | null = null;
    if (caller.role === "VOLUNTEER") {
      if (query.cursor) return fail(400, "Invalid limit or cursor.");
      active = (await reservationsForVolunteer(deps.doc, deps.table, caller.sub)).filter(
        (r) => r.status === "HELD" || r.status === "COLLECTED",
      );
    } else {
      const shelterIds = (
        caller.role === "SHELTER_MANAGER"
          ? [...caller.shelterIds]
          : (await deps.shelters.list()).map((s) => s.shelterId)
      ).toSorted();
      const at = allocationCursor(query.cursor);
      // A cursor only ever names a shelter this caller may list.
      if (at === "invalid" || (at && !shelterIds.includes(at.shelterId))) return fail(400, "Invalid limit or cursor.");
      active = [];
      let i = at ? shelterIds.indexOf(at.shelterId) : 0;
      let start = at?.key;
      while (i >= 0 && i < shelterIds.length && active.length < limit) {
        const shelterId = shelterIds[i]!;
        const page = await activeAllocationsPage(deps.doc, deps.table, shelterId, limit - active.length, start);
        active.push(
          ...(caller.role === "COLLECTION_CENTRE_MANAGER"
            ? page.reservations.filter((r) => caller.centreIds.has(r.centreId))
            : page.reservations),
        );
        if (page.next) {
          start = page.next;
          if (active.length >= limit) nextCursor = encodeAllocationCursor(shelterId, page.next);
        } else {
          start = undefined;
          i += 1;
          if (active.length >= limit && i < shelterIds.length)
            nextCursor = encodeAllocationCursor(shelterIds[i]!, undefined);
        }
      }
    }
    const names = new Map<string, string>();
    await Promise.all(
      [...new Set(active.map((r) => r.volunteerId))].map(async (sub) => {
        const u = await deps.users.get(sub);
        names.set(sub, u ? displayName(u.name) : "Volunteer");
      }),
    );
    return ok({
      reservations: active
        .map((r) => ({ ...r, volunteerName: names.get(r.volunteerId) ?? "Volunteer" }))
        .toSorted((x, y) => x.expiresAt - y.expiresAt),
      nextCursor,
    });
  }

  // POST /v1/reservations  { requestId, centreId, item, quantity, shelterId, vehicleId? }
  if (method === "POST" && a === "reservations" && !b) {
    if (!can(caller, "reservation.claim")) return FORBIDDEN("claim stock");
    if (!isId(body.requestId) || !isId(body.centreId) || !isId(body.shelterId) || typeof body.item !== "string") {
      return fail(400, "requestId, centreId, item and shelterId are required.");
    }
    if (!isDonationItem(body.item)) return fail(400, "item must be THERMAL_BLANKET, WINTER_COAT or SLEEPING_BAG.");
    if (body.vehicleId !== undefined && !isId(body.vehicleId)) return fail(400, "Invalid vehicleId.");
    const centre = await getCentre(deps.doc, deps.table, body.centreId);
    if (!centre?.active) return fail(400, "Unknown or inactive collection centre.");
    const res = await claim(
      deps.doc,
      deps.table,
      {
        requestId: body.requestId,
        centreId: body.centreId,
        item: body.item,
        quantity: Number(body.quantity),
        shelterId: body.shelterId,
        vehicleId: body.vehicleId,
        // Always the caller: a volunteer can never claim in someone else's name.
        volunteerId: caller.sub,
      },
      now,
    );
    return { status: res.status, body: res };
  }

  // POST /v1/reservations/{requestId}/{cancel|collect|deliver}
  if (method === "POST" && a === "reservations" && isId(b) && c && !d) {
    const r = await getReservation(deps.doc, deps.table, b);
    if (!r) return fail(404, "Reservation not found.");
    const mine = r.volunteerId === caller.sub;
    const centreStaff = can(caller, "reservation.centre", { centreId: r.centreId });
    if (c === "cancel") {
      if (!mine && !centreStaff) return FORBIDDEN("cancel this reservation");
      return (await release(deps.doc, deps.table, r, "CANCELLED", now, caller.sub))
        ? ok({ status: "CANCELLED" })
        : fail(409, "This reservation is no longer held.");
    }
    if (c === "collect") {
      if (!mine && !centreStaff) return FORBIDDEN("confirm this pickup");
      return (await collect(deps.doc, deps.table, r, now, caller.sub)) === "ok"
        ? ok({ status: "COLLECTED" })
        : fail(409, "This hold has expired or changed. Claim the stock again.");
    }
    if (c === "deliver") {
      if (!mine && caller.role !== "PLATFORM_ADMIN") return FORBIDDEN("confirm this handover");
      if (typeof body.pin !== "string" || !/^\d{4,8}$/.test(body.pin)) return fail(400, "A 4–8 digit PIN is required.");
      const result = await deliver(deps.doc, deps.table, r, body.pin, now, caller.sub);
      if (result === "ok") return ok({ status: "DELIVERED" });
      if (result === "pin-mismatch") return fail(403, "The shelter PIN does not match.");
      if (result === "pin-locked") return fail(429, "Too many wrong PINs. Try again in 15 minutes.");
      if (result === "no-pin-set") return fail(409, "This shelter has not set a handover PIN.");
      return fail(409, "This reservation is not out for delivery.");
    }
  }

  // ---------------------------------------------------------------- volunteers and vans

  // GET /v1/volunteers?limit=&cursor=
  // Volunteers see only themselves. Managers and viewers see approved volunteers
  // (ACTIVE, INVITED); admins also see SUSPENDED ones. Never emails or full names.
  if (method === "GET" && a === "volunteers" && !b) {
    const limit = pageLimit(query.limit);
    // The index key holds the volunteer's email, so the cursor carries only
    // the last volunteer's id (already in the list) and the key is rebuilt here.
    const cursor = await userCursorKey(deps, query.cursor, "VOLUNTEER");
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    if (caller.role === "VOLUNTEER") {
      const me = await deps.users.get(caller.sub);
      const mine = await reservationsForVolunteer(deps.doc, deps.table, caller.sub);
      return ok({
        volunteers: me
          ? [
              {
                volunteerId: me.sub,
                displayName: displayName(me.name),
                status: me.status,
                activeAssignments: assignmentsOf(mine),
              },
            ]
          : [],
        nextCursor: null,
      });
    }
    const statuses = new Set<"ACTIVE" | "INVITED" | "SUSPENDED">(
      caller.role === "PLATFORM_ADMIN" ? ["ACTIVE", "INVITED", "SUSPENDED"] : ["ACTIVE", "INVITED"],
    );
    const page = await listVolunteers(deps.doc, deps.table, { limit, startKey: cursor, statuses });
    return ok({ volunteers: page.volunteers, nextCursor: userCursor(page.next) });
  }

  // GET /v1/vehicles?limit=&cursor=
  if (method === "GET" && a === "vehicles" && !b) {
    const limit = pageLimit(query.limit);
    const cursor = decodeCursor(query.cursor, { gsi1pk: "VEHICLES" });
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await listVehicles(deps.doc, deps.table, { limit, startKey: cursor });
    return ok({ vehicles: page.vehicles, nextCursor: encodeCursor(page.next), tracking: "none" });
  }

  // POST /v1/vehicles  { vehicleId, label, capacitySlots, homeCentreId? }  (admin registers a van)
  if (method === "POST" && a === "vehicles" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("register vans");
    if (!isId(body.vehicleId) || typeof body.label !== "string" || !body.label.trim() || body.label.length > 80) {
      return fail(400, "vehicleId and label are required.");
    }
    if (!isInt(body.capacitySlots, 1, 10_000)) return fail(400, "capacitySlots must be a whole number from 1.");
    if (body.homeCentreId !== undefined && !isId(body.homeCentreId)) return fail(400, "Invalid homeCentreId.");
    if (isId(body.homeCentreId) && !(await getCentre(deps.doc, deps.table, body.homeCentreId))) {
      return fail(400, "Unknown collection centre.");
    }
    const created = await createVehicle(
      deps.doc,
      deps.table,
      {
        vehicleId: body.vehicleId,
        label: body.label.trim(),
        capacitySlots: body.capacitySlots,
        homeCentreId: isId(body.homeCentreId) ? body.homeCentreId : null,
      },
      iso(now),
    );
    if (created === "exists") return fail(409, "A van with that id already exists.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "vehicle.register",
      target: `VEHICLE#${body.vehicleId}`,
      ref: randomUUID(),
      nowMs: now,
    });
    return ok({ vehicleId: body.vehicleId }, 201);
  }

  // PATCH /v1/vehicles/{id}  { status: AVAILABLE|OUT_OF_SERVICE, expectedVersion }
  // Admins, or managers of the van's home centre. Holds already on the van are unaffected.
  if (method === "PATCH" && a === "vehicles" && isId(b) && !c) {
    const vehicle = await getVehicle(deps.doc, deps.table, b);
    if (!vehicle) return fail(404, "Unknown van.");
    const allowed =
      can(caller, "admin") ||
      (vehicle.homeCentreId !== null && can(caller, "centre.manage", { centreId: vehicle.homeCentreId }));
    if (!allowed) return FORBIDDEN("change this van");
    if (!VEHICLE_STATUSES.includes(body.status as VehicleStatus)) {
      return fail(400, "status must be AVAILABLE or OUT_OF_SERVICE.");
    }
    if (!isInt(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) return fail(400, "expectedVersion is required.");
    const done = await setVehicleStatus(
      deps.doc,
      deps.table,
      b,
      body.status as VehicleStatus,
      body.expectedVersion,
      iso(now),
    );
    if (!done) return fail(409, "The van was updated by someone else. Reload and try again.");
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "vehicle.status",
      target: `VEHICLE#${b}`,
      ref: randomUUID(),
      nowMs: now,
      detail: { status: body.status },
    });
    return ok({ vehicle: await getVehicle(deps.doc, deps.table, b) });
  }

  // GET /v1/config/realtime: where the browser subscribes for live updates.
  if (method === "GET" && a === "config" && b === "realtime" && !c) {
    return deps.realtime
      ? ok({ ...deps.realtime, channel: "/village/*" })
      : fail(404, "Live updates are not configured.");
  }

  // ---------------------------------------------------------------- administration
  if (method === "GET" && a === "audit" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("read the audit log");
    return auditPage(deps, iso(now).slice(0, 10), query, now);
  }
  if (method === "GET" && a === "audit" && isPeriod(b) && !c) {
    if (!can(caller, "admin")) return FORBIDDEN("read the audit log");
    return auditPage(deps, b, query, now);
  }

  if (method === "GET" && a === "config" && b === "demand-policy" && !c) {
    return ok({ policy: await loadPolicy(deps.doc, deps.table) });
  }
  if (method === "PUT" && a === "config" && b === "demand-policy" && !c) {
    if (!can(caller, "admin")) return FORBIDDEN("change the demand policy");
    const problems = validatePolicy(body.policy);
    if (problems.length) return fail(400, problems.join(" "));
    const policy = body.policy as DemandPolicy;
    await savePolicy(deps.doc, deps.table, policy, caller.sub, iso(now));
    await writeAudit(deps.doc, deps.table, {
      actor: caller.sub,
      action: "config.demand_policy",
      target: "CONFIG#demand-policy",
      ref: policy.version,
      nowMs: now,
    });
    return ok({ policy });
  }

  if (method === "GET" && a === "users" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("list users");
    const limit = pageLimit(query.limit);
    const cursor = await userCursorKey(deps, query.cursor);
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await deps.users.listPage(limit, cursor);
    return ok({ users: page.users.map(publicUser), nextCursor: userCursor(page.next) });
  }

  // POST /v1/users  { email, name, role, shelterIds?, centreIds? }  (invitation)
  if (method === "POST" && a === "users" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("invite users");
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const shelterIds = idList(body.shelterIds);
    const centreIds = idList(body.centreIds);
    if (!isEmail(email) || !name || !isRole(body.role) || !shelterIds || !centreIds) {
      return fail(400, "email, name, role and valid shelterIds / centreIds are required.");
    }
    if (body.role === "SHELTER_MANAGER" && shelterIds.length === 0) return fail(400, "Assign at least one shelter.");
    if (body.role === "COLLECTION_CENTRE_MANAGER" && centreIds.length === 0)
      return fail(400, "Assign at least one centre.");
    for (const id of shelterIds) if (!(await deps.shelters.get(id))) return fail(400, `Unknown shelter ${id}.`);
    for (const id of centreIds)
      if (!(await getCentre(deps.doc, deps.table, id))) return fail(400, `Unknown centre ${id}.`);
    let invited: { sub: string; username: string };
    try {
      invited = await deps.idp.invite(email, name);
    } catch (err) {
      if (err instanceof AuthError && err.code === "USER_EXISTS")
        return fail(409, "That email already has an account.");
      throw err;
    }
    try {
      await deps.idp.addToGroup(invited.username, GROUP_FOR_ROLE[body.role]);
      const created = await deps.users.create(
        {
          sub: invited.sub,
          email,
          name,
          role: body.role,
          status: "INVITED",
          shelterIds: body.role === "SHELTER_MANAGER" ? shelterIds : [],
          centreIds: body.role === "COLLECTION_CENTRE_MANAGER" ? centreIds : [],
          createdAt: iso(now),
          invitedBy: caller.sub,
        },
        {
          actor: caller.sub,
          action: "user.invite",
          target: `USER#${invited.sub}`,
          ref: randomUUID(),
          nowMs: now,
          detail: { role: body.role, shelterIds, centreIds },
        },
      );
      if (created === "exists") {
        await undoInvite(deps, invited);
        return fail(409, "That user already exists.");
      }
      return ok({ sub: invited.sub, status: "INVITED" }, 201);
    } catch (err) {
      // The Cognito account exists but its profile doesn't: remove the account,
      // so the address can be invited again and no orphan is left behind.
      log.error("user.invite_failed", { sub: invited.sub, error: errorName(err) });
      await undoInvite(deps, invited);
      return fail(503, "The invitation couldn't be completed, so nothing was created. Try again.");
    }
  }

  // PATCH /v1/users/{sub}  { status?: ACTIVE|SUSPENDED, shelterIds?, centreIds? }
  if (method === "PATCH" && a === "users" && isId(b) && !c) {
    if (!can(caller, "admin")) return FORBIDDEN("change users");
    if (b === caller.sub && body.status === "SUSPENDED") return fail(400, "You can't suspend yourself.");
    const user = await deps.users.get(b);
    if (!user) return fail(404, "Unknown user.");
    const change: { status?: "ACTIVE" | "SUSPENDED"; shelterIds?: string[]; centreIds?: string[] } = {};
    if (body.status !== undefined) {
      if (body.status !== "ACTIVE" && body.status !== "SUSPENDED")
        return fail(400, "status must be ACTIVE or SUSPENDED.");
      change.status = body.status;
    }
    if (body.expectedVersion !== undefined && !isInt(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) {
      return fail(400, "expectedVersion must be a whole number.");
    }
    if (body.shelterIds !== undefined || body.centreIds !== undefined) {
      const shelterIds = idList(body.shelterIds ?? user.shelterIds);
      const centreIds = idList(body.centreIds ?? user.centreIds);
      if (!shelterIds || !centreIds) return fail(400, "Invalid shelterIds / centreIds.");
      // Places only mean something for the matching manager role (permissions.ts),
      // and a manager with none could do nothing: refuse both, as invitations do.
      if (user.role === "SHELTER_MANAGER") {
        if (shelterIds.length === 0) return fail(400, "Assign at least one shelter.");
        if (centreIds.length > 0) return fail(400, "Shelter managers aren't assigned centres.");
      } else if (user.role === "COLLECTION_CENTRE_MANAGER") {
        if (centreIds.length === 0) return fail(400, "Assign at least one centre.");
        if (shelterIds.length > 0) return fail(400, "Centre managers aren't assigned shelters.");
      } else if (shelterIds.length > 0 || centreIds.length > 0) {
        return fail(400, "Only shelter and centre managers are assigned places.");
      }
      for (const id of shelterIds) if (!(await deps.shelters.get(id))) return fail(400, `Unknown shelter ${id}.`);
      for (const id of centreIds)
        if (!(await getCentre(deps.doc, deps.table, id))) return fail(400, `Unknown centre ${id}.`);
      change.shelterIds = shelterIds;
      change.centreIds = centreIds;
    }
    if (change.status === undefined && change.shelterIds === undefined) return fail(400, "Nothing to change.");
    // The change and its audit entry commit together, or not at all.
    const result = await deps.users.update(
      b,
      change,
      {
        actor: caller.sub,
        action: "user.update",
        target: `USER#${b}`,
        ref: randomUUID(),
        nowMs: now,
        detail: {
          status: change.status ?? null,
          fromStatus: user.status,
          shelterIds: change.shelterIds ?? null,
          centreIds: change.centreIds ?? null,
          fromShelterIds: change.shelterIds ? user.shelterIds : null,
          fromCentreIds: change.centreIds ? user.centreIds : null,
        },
      },
      body.expectedVersion as number | undefined,
    );
    if (result === "missing") return fail(404, "Unknown user.");
    if (result === "conflict") return fail(409, "This user was changed by someone else. Reload and try again.");
    let sessionsEnded = true;
    if (change.status === "SUSPENDED") {
      // The data API already refuses this user (status is checked on every
      // request). Ending their Cognito sessions stops new tokens; if Cognito is
      // unreachable the suspension still stands, and the admin is told.
      sessionsEnded = await deps.idp.globalSignOut(user.email).then(
        () => true,
        () => false,
      );
    }
    return ok({
      user: publicUser((await deps.users.get(b))!),
      ...(change.status === "SUSPENDED" ? { sessionsEnded } : {}),
    });
  }

  if (method === "GET" && a === "access-requests" && !b) {
    if (!can(caller, "admin")) return FORBIDDEN("review access requests");
    const limit = pageLimit(query.limit);
    const cursor = decodeCursor(query.cursor, { gsi1pk: "REQUEST#PENDING" });
    if (limit === "invalid" || cursor === "invalid") return fail(400, "Invalid limit or cursor.");
    const page = await deps.requests.listPending(limit, cursor);
    return ok({ requests: page.requests, nextCursor: encodeCursor(page.next) });
  }

  // POST /v1/access-requests/{id}/{approve|reject}
  if (method === "POST" && a === "access-requests" && isId(b) && (c === "approve" || c === "reject") && !d) {
    if (!can(caller, "admin")) return FORBIDDEN("review access requests");
    const req = await deps.requests.get(b);
    if (!req) return fail(404, "Unknown request.");
    // The conditional decision makes approval happen once, even if two admins click.
    const decided = await deps.requests.decide(b, c === "approve" ? "APPROVED" : "REJECTED", caller.sub, iso(now), {
      actor: caller.sub,
      action: `access_request.${c}`,
      target: `REQUEST#${b}`,
      ref: b,
      nowMs: now,
    });
    if (!decided) return fail(409, "This request has already been decided.");
    if (c === "reject") return ok({ status: "REJECTED" });
    // If the invitation fails, the approval is undone and the request goes back
    // in the queue, so it is never "approved" with no account behind it.
    const reopen = async (reason: string) => {
      const back = await deps.requests.reopen(b, caller.sub, {
        actor: caller.sub,
        action: "access_request.reopen",
        target: `REQUEST#${b}`,
        ref: `${b}#reopen#${now}`,
        nowMs: now,
        detail: { reason },
      });
      if (!back) log.error("access_request.reopen_failed", { requestId: b });
      return fail(503, "The invitation couldn't be sent, so the request is back in the queue. Try again.");
    };
    let invited: { sub: string; username: string };
    try {
      invited = await deps.idp.invite(req.email, req.name);
    } catch (err) {
      if (err instanceof AuthError && err.code === "USER_EXISTS") {
        return ok({ status: "APPROVED", note: "That email already has an account; no new invitation was sent." });
      }
      log.error("access_request.invite_failed", { requestId: b, error: errorName(err) });
      return reopen("invite_failed");
    }
    try {
      await deps.idp.addToGroup(invited.username, GROUP_FOR_ROLE.VOLUNTEER);
      const created = await deps.users.create({
        sub: invited.sub,
        email: req.email,
        name: req.name,
        role: "VOLUNTEER",
        status: "INVITED",
        shelterIds: [],
        centreIds: [],
        createdAt: iso(now),
        invitedBy: caller.sub,
      });
      if (created === "exists") throw new Error("profile already exists");
      return ok({ status: "APPROVED", sub: invited.sub }, 201);
    } catch (err) {
      log.error("access_request.invite_failed", { requestId: b, sub: invited.sub, error: errorName(err) });
      await undoInvite(deps, invited);
      return reopen("profile_failed");
    }
  }

  return fail(404, "Not found");
}

/** Removes a Cognito account created moments ago whose records couldn't be written. */
async function undoInvite(deps: HttpDeps, invited: { sub: string; username: string }) {
  try {
    await deps.idp.deleteInvited(invited.username);
    log.warn("user.invite_rolled_back", { sub: invited.sub });
  } catch (err) {
    // Left for an admin: the runbook's orphan check lists accounts with no profile.
    log.error("user.invite_rollback_failed", { sub: invited.sub, error: errorName(err) });
  }
}
