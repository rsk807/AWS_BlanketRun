/**
 * In-browser model of the planned reservation write, used by the Concurrency
 * view. It follows DynamoDB TransactWriteItems semantics:
 *
 *  - One transaction with two actions:
 *      Update the inventory item  SET availableQty = availableQty - :qty,
 *                                     reservedQty  = reservedQty  + :qty
 *                                 ADD version :one
 *                                 ConditionExpression availableQty >= :qty
 *      Put the reservation item   ConditionExpression attribute_not_exists(PK)
 *                                 (PK = RES#<requestId>, the idempotency key)
 *  - All or nothing: if either condition fails the whole transaction is
 *    cancelled (TransactionCanceledException) with one CancellationReason per
 *    action, and nothing is written.
 *  - Writes to the same item are serialized; a transaction that collides with
 *    another in flight can be cancelled with TransactionConflict, and the API
 *    retries it. The scenarios below show the serialized outcome.
 *
 * Nothing here talks to AWS. It is a faithful, deterministic illustration.
 */

export interface InventoryRecord {
  availableQty: number;
  reservedQty: number;
  version: number;
}

export interface Reservation {
  requestId: string;
  claimant: string;
  qty: number;
}

export type Actor = "A" | "B" | "DB";

export interface Step {
  actor: Actor;
  stage: "request" | "transact" | "commit" | "cancel" | "respond";
  title: string;
  /** Request or response shown alongside the step. */
  code?: string;
  /** HTTP status the API returns to the claimant, if this step responds. */
  status?: 200 | 201 | 409;
  inventory: InventoryRecord;
  reservations: Reservation[];
}

export interface Claim {
  actor: "A" | "B";
  claimant: string;
  qty: number;
  requestId: string;
}

export interface Scenario {
  id: string;
  title: string;
  summary: string;
  initial: InventoryRecord;
  claims: Claim[];
  steps: Step[];
}

const KEY = '{ "PK": "CENTRE#harbor", "SK": "ITEM#THERMAL_BLANKET" }';

function transactRequest(claim: Claim) {
  return `TransactWriteItems
  Update  Key ${KEY}
          SET availableQty = availableQty - :qty,
              reservedQty  = reservedQty  + :qty
          ADD version :one
          Condition availableQty >= :qty        (:qty = ${claim.qty})
  Put     Item { "PK": "RES#${claim.requestId}", "qty": ${claim.qty} }
          Condition attribute_not_exists(PK)`;
}

/** Applies one claim to the store with DynamoDB's all-or-nothing rules. */
function apply(
  claim: Claim,
  inv: InventoryRecord,
  reservations: Reservation[],
): { ok: true; inv: InventoryRecord; reservations: Reservation[] } | { ok: false; reason: "stock" | "duplicate" } {
  const duplicate = reservations.some((r) => r.requestId === claim.requestId);
  const enough = inv.availableQty >= claim.qty;
  if (!enough) return { ok: false, reason: "stock" };
  if (duplicate) return { ok: false, reason: "duplicate" };
  return {
    ok: true,
    inv: {
      availableQty: inv.availableQty - claim.qty,
      reservedQty: inv.reservedQty + claim.qty,
      version: inv.version + 1,
    },
    reservations: [...reservations, { requestId: claim.requestId, claimant: claim.claimant, qty: claim.qty }],
  };
}

/** Builds the step-by-step timeline for an ordered list of attempts. */
function play(initial: InventoryRecord, attempts: { claim: Claim; retryOfLostResponse?: boolean }[]): Step[] {
  let inv = initial;
  let reservations: Reservation[] = [];
  const steps: Step[] = [];
  for (const { claim, retryOfLostResponse } of attempts) {
    steps.push({
      actor: claim.actor,
      stage: "request",
      title: retryOfLostResponse
        ? `${claim.claimant} retries (same request id ${claim.requestId})`
        : `${claim.claimant} claims ${claim.qty} blankets`,
      code: `POST /reservations\n{ "requestId": "${claim.requestId}", "qty": ${claim.qty} }`,
      inventory: inv,
      reservations,
    });
    steps.push({
      actor: "DB",
      stage: "transact",
      title: "API sends one conditional transaction",
      code: transactRequest(claim),
      inventory: inv,
      reservations,
    });
    const result = apply(claim, inv, reservations);
    if (result.ok) {
      inv = result.inv;
      reservations = result.reservations;
      steps.push({
        actor: "DB",
        stage: "commit",
        title: `Both conditions hold: committed (${inv.availableQty} left)`,
        inventory: inv,
        reservations,
      });
      steps.push({
        actor: claim.actor,
        stage: "respond",
        title: retryOfLostResponse ? "Reservation confirmed" : `${claim.claimant} gets the reservation`,
        status: 201,
        code: `201 Created\n{ "reservationId": "RES#${claim.requestId}", "qty": ${claim.qty} }`,
        inventory: inv,
        reservations,
      });
    } else if (result.reason === "stock") {
      steps.push({
        actor: "DB",
        stage: "cancel",
        title: `Condition failed: only ${inv.availableQty} available. Nothing written`,
        code: `TransactionCanceledException
CancellationReasons: [
  { "Code": "ConditionalCheckFailed" },   // inventory update
  { "Code": "None" }                      // reservation put
]`,
        inventory: inv,
        reservations,
      });
      steps.push({
        actor: claim.actor,
        stage: "respond",
        title: `${claim.claimant} is told the stock is gone`,
        status: 409,
        code: `409 Conflict\n{ "error": "INSUFFICIENT_STOCK", "available": ${inv.availableQty} }`,
        inventory: inv,
        reservations,
      });
    } else {
      const existing = reservations.find((r) => r.requestId === claim.requestId);
      steps.push({
        actor: "DB",
        stage: "cancel",
        title: "Duplicate request id: the whole transaction is cancelled, stock untouched",
        code: `TransactionCanceledException
CancellationReasons: [
  { "Code": "None" },                     // inventory update
  { "Code": "ConditionalCheckFailed" }    // RES#${claim.requestId} already exists
]`,
        inventory: inv,
        reservations,
      });
      steps.push({
        actor: claim.actor,
        stage: "respond",
        title: "API returns the original reservation",
        status: 200,
        code: `200 OK\n{ "reservationId": "RES#${claim.requestId}", "qty": ${existing?.qty ?? claim.qty} }`,
        inventory: inv,
        reservations,
      });
    }
  }
  return steps;
}

const A = (qty: number, requestId: string): Claim => ({ actor: "A", claimant: "Arjun", qty, requestId });
const B = (qty: number, requestId: string): Claim => ({ actor: "B", claimant: "Kofi", qty, requestId });

function scenario(
  id: string,
  title: string,
  summary: string,
  initial: InventoryRecord,
  attempts: { claim: Claim; retryOfLostResponse?: boolean }[],
): Scenario {
  const claims = attempts.filter((a) => !a.retryOfLostResponse).map((a) => a.claim);
  return { id, title, summary, initial, claims, steps: play(initial, attempts) };
}

export const SCENARIOS: Scenario[] = [
  scenario(
    "enough",
    "Two claims, enough stock",
    "Both volunteers claim at once and there is enough for both. The service serializes the two writes; both commit and the counts stay exact.",
    { availableQty: 30, reservedQty: 0, version: 7 },
    [{ claim: A(12, "a1f3") }, { claim: B(10, "b7c2") }],
  ),
  scenario(
    "race",
    "Race for the last blankets",
    "Only 18 left and the claims add up to 22. The first write commits; the second fails its stock condition and nothing is written for it.",
    { availableQty: 18, reservedQty: 0, version: 7 },
    [{ claim: A(12, "a1f3") }, { claim: B(10, "b7c2") }],
  ),
  scenario(
    "retry",
    "Retried request",
    "Arjun's reservation commits but the response is lost, so his app retries with the same request id. The reservation put's condition cancels the retry: stock is reserved once.",
    { availableQty: 30, reservedQty: 0, version: 7 },
    [{ claim: A(12, "a1f3") }, { claim: A(12, "a1f3"), retryOfLostResponse: true }],
  ),
];

/** Invariants the view checks at every step. */
export function consistency(s: Scenario, step: Step) {
  const total = s.initial.availableQty + s.initial.reservedQty;
  const reservedByRecords = step.reservations.reduce((n, r) => n + r.qty, 0);
  return [
    {
      label: "Available + reserved stays constant",
      detail: `${step.inventory.availableQty} + ${step.inventory.reservedQty} = ${total}`,
      ok: step.inventory.availableQty + step.inventory.reservedQty === total,
    },
    {
      label: "Stock never goes negative",
      detail: `availableQty = ${step.inventory.availableQty}`,
      ok: step.inventory.availableQty >= 0,
    },
    {
      label: "Every reserved unit has a reservation record",
      detail: `${reservedByRecords} in records, ${step.inventory.reservedQty - s.initial.reservedQty} reserved`,
      ok: reservedByRecords === step.inventory.reservedQty - s.initial.reservedQty,
    },
  ];
}
