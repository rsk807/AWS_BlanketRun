import { requestLiveRefresh } from "@/services/live-sync";
import { useVillageStore } from "@/store/village-store";

import {
  addDonationLive,
  cancelLive,
  changePlanLive,
  claimLive,
  collectLive,
  confirmRouteChangeLive,
  decideNeedLive,
  deliverLive,
  processIntakeLive,
  updateCountsLive,
  type OpsResult,
  type UiClaimResult,
} from "./live-api";

import type { RouteChange } from "@/store/operations";
import type { GarmentSize, IntakeBatch } from "@/types/domain";
import type { ClaimRequest, NeedDecision, SupplyItem } from "@blanketrun/domain";

/**
 * The workflow actions, the same for every page. With sample data they run
 * the in-browser rules, as before. Signed in (live data) they call the API
 * and resolve only once it has answered; a success is reported only after
 * the API confirmed it, and the screen is re-read before the promise settles,
 * so what the page shows next is the saved state.
 */
export interface OpsActions {
  live: boolean;
  claim: (req: ClaimRequest) => Promise<UiClaimResult>;
  collect: (reservationId: string) => Promise<OpsResult>;
  deliver: (reservationId: string, pin: string) => Promise<OpsResult>;
  cancel: (reservationId: string) => Promise<OpsResult>;
  addDonation: (
    centreId: string,
    item: IntakeBatch["itemType"],
    quantity: number,
    donorRef: string,
  ) => Promise<OpsResult>;
  processIntake: (batchId: string, accepted: number, size: GarmentSize, reasons: string[]) => Promise<OpsResult>;
  decideNeed: (shelterId: string, item: SupplyItem, decision: NeedDecision) => Promise<OpsResult>;
  updateShelterCounts: (
    shelterId: string,
    occupancy: number,
    stock: { BLANKET: number; JACKET: number },
  ) => Promise<OpsResult>;
  proposeDemandChange: (shelterId: string, item: SupplyItem, newApproved: number) => Promise<RouteChange | null>;
  confirmRouteChange: (id: string) => Promise<OpsResult>;
  dismissRouteChange: (id: string) => void;
}

const store = () => useVillageStore.getState();

/** After a write: re-read, then hand back the API's answer. */
async function settled<T>(result: Promise<T>): Promise<T> {
  const r = await result;
  await requestLiveRefresh();
  return r;
}

const fromSampleClaim = (req: ClaimRequest): UiClaimResult => {
  const r = store().claimStock(req);
  if (r.kind === "reserved" || r.kind === "duplicate") return { kind: r.kind };
  if (r.kind === "conflict") return { kind: "conflict", available: r.available };
  return { kind: "invalid", reason: r.reason };
};

const NO_TONIGHT: OpsResult = {
  ok: false,
  message: "There's no suggestion for tonight yet (it appears after the hourly forecast run). Nothing was saved.",
};

/** Idempotency key for a donation: a new one per submitted form. */
const newIntakeId = () => `in-${crypto.randomUUID()}`;

export function opsActions(live: boolean): OpsActions {
  if (!live) {
    return {
      live,
      claim: async (req) => fromSampleClaim(req),
      collect: async (id) => store().collect(id),
      deliver: async (id, pin) => store().deliver(id, pin),
      cancel: async (id) => store().cancelReservation(id),
      addDonation: async (c, item, q, donor) => store().addDonation(c, item, q, donor),
      processIntake: async (id, accepted, size, reasons) => store().processIntake(id, accepted, size, reasons),
      decideNeed: async (s, item, d) => store().decideNeed(s, item, d),
      updateShelterCounts: async (s, occ, stock) => store().updateShelterCounts(s, occ, stock),
      proposeDemandChange: async (s, item, n) => store().proposeDemandChange(s, item, n),
      confirmRouteChange: async (id) => store().confirmRouteChange(id),
      dismissRouteChange: (id) => store().dismissRouteChange(id),
    };
  }
  return {
    live,
    claim: (req) => {
      // The API always records the signed-in user as the volunteer.
      const { volunteerId: _ignored, ...rest } = req;
      return settled(claimLive(rest));
    },
    collect: (id) => settled(collectLive(id)),
    deliver: (id, pin) => settled(deliverLive(id, pin)),
    cancel: (id) => settled(cancelLive(id)),
    addDonation: (c, item, q, donor) => settled(addDonationLive(c, item, q, donor, newIntakeId())),
    processIntake: (id, accepted, size, reasons) => {
      const batch = store().intake.find((b) => b.id === id);
      if (!batch) return Promise.resolve({ ok: false, message: "That batch is no longer listed. Nothing was saved." });
      return settled(processIntakeLive(batch.centreId, id, accepted, batch.quantity - accepted, size, reasons));
    },
    decideNeed: (s, item, d) => {
      const need = store().needs[s];
      if (!need) return Promise.resolve(NO_TONIGHT);
      return settled(decideNeedLive(s, need.periodKey, item, d, need.revision));
    },
    updateShelterCounts: (s, occ, stock) => {
      const version = store().shelters.find((x) => x.id === s)?.version;
      if (version === undefined)
        return Promise.resolve({ ok: false, message: "Reload and try again. Nothing was saved." });
      return settled(updateCountsLive(s, occ, stock, version));
    },
    proposeDemandChange: async (s, item, n) => {
      const need = store().needs[s];
      if (!need) return null;
      const plan = await changePlanLive(s, need.periodKey, item, n);
      if (!plan) return null;
      // Nothing allocated would be affected: the edit can go straight through.
      const empty = !plan.holdAdjustments.length && !plan.diversions.length && !plan.returnToCentre.length;
      const change: RouteChange = {
        id: `rc-${crypto.randomUUID()}`,
        shelterId: s,
        item,
        fromApproved: need.items[item].approved ?? 0,
        toApproved: n,
        plan,
        status: empty ? "DISMISSED" : "PROPOSED",
        createdAt: Date.now(),
      };
      if (empty) return change;
      // A proposal is only shown, not saved; confirming it is what writes.
      useVillageStore.setState((st) => ({ routeChanges: [change, ...st.routeChanges] }));
      return change;
    },
    confirmRouteChange: async (id) => {
      const change = store().routeChanges.find((c) => c.id === id);
      if (!change || change.status !== "PROPOSED") return { ok: false, message: "This proposal is no longer open." };
      const r = await confirmRouteChangeLive(change.shelterId, change.plan);
      if (r.ok) {
        // The new approval itself, now that the allocated stock has been dealt with.
        const need = store().needs[change.shelterId];
        const decided = need
          ? await decideNeedLive(
              change.shelterId,
              need.periodKey,
              change.item,
              { kind: "edit", quantity: change.toApproved },
              need.revision,
            )
          : NO_TONIGHT;
        await requestLiveRefresh();
        if (!decided.ok)
          return { ok: false, message: `Holds were adjusted, but the new approval wasn't saved: ${decided.message}` };
        useVillageStore.setState((st) => ({
          routeChanges: st.routeChanges.map((c) =>
            c.id === id ? { ...c, status: "CONFIRMED" as const, decidedAt: Date.now() } : c,
          ),
        }));
        return r;
      }
      return r;
    },
    dismissRouteChange: (id) =>
      useVillageStore.setState((st) => ({
        routeChanges: st.routeChanges.map((c) =>
          c.id === id ? { ...c, status: "DISMISSED" as const, decidedAt: Date.now() } : c,
        ),
      })),
  };
}

export function useOpsActions(): OpsActions {
  const live = useVillageStore((s) => s.dataMode === "live");
  return opsActions(live);
}
