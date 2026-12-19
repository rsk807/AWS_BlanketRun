import {
  DEFAULT_DEMAND_POLICY,
  SUPPLY_ITEMS,
  outstandingForItem,
  suggestionChangedSinceDecision,
  type NeedDecision,
  type NeedItem,
  type NeedRecord,
  type SupplyItem,
} from "@blanketrun/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

import {
  Button,
  Panel,
  ShowInVillage,
  SourceNotice,
  StatusText,
  UrgencyBadge,
  ViewHeader,
  type Tone,
} from "@/components/dashboard/dashboard-ui";
import { WorkspacePanel } from "@/components/layout/WorkspacePanel";
import {
  ColdWaveAlert,
  DemandSupplyPanel,
  ForecastProvenance,
  fmtLocalWallClock,
  fmtTemp,
} from "@/components/ops/ops-ui";
import { useAuthUser } from "@/lib/auth-session";
import { setHandoverPinLive } from "@/lib/live-api";
import { formatLocalTime } from "@/lib/local-clock";
import { useOpsActions } from "@/lib/ops-actions";
import { useTonight } from "@/lib/ops-selectors";
import { byUrgency, shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { SUPPLY_LABEL, type RouteChange } from "@/store/operations";
import { useVillageStore } from "@/store/village-store";

import type { Shelter } from "@/types/domain";

export const Route = createFileRoute("/shelters")({
  head: () =>
    pageHead(
      "/shelters",
      "Shelters & demand",
      "Tonight's blanket and jacket requirement per shelter, from the overnight forecast, with approvals.",
    ),
  component: SheltersPage,
});

const STATUS: Record<NeedItem["status"], { tone: Tone; label: string }> = {
  PENDING_REVIEW: { tone: "hold", label: "Awaiting review" },
  ACCEPTED: { tone: "ok", label: "Accepted" },
  EDITED: { tone: "ok", label: "Approved (edited)" },
  REJECTED: { tone: "neutral", label: "Rejected" },
};

const ACTION_LABEL: Record<string, string> = {
  SUGGESTION_CREATED: "Suggestion created",
  SUGGESTION_UPDATED: "Suggestion updated",
  ACCEPTED: "Accepted",
  EDITED: "Edited",
  REJECTED: "Rejected",
  DELIVERY_RECORDED: "Delivery recorded",
};

const itemName = (i: SupplyItem) => (i === "BLANKET" ? "Blankets" : "Jackets");

function useFeedback() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const node = msg ? (
    <p
      role={msg.ok ? "status" : "alert"}
      className={cn("mt-2 text-[13px] font-medium", msg.ok ? "text-ok" : "text-short")}
    >
      {msg.text}
    </p>
  ) : null;
  return { show: (ok: boolean, text: string) => setMsg({ ok, text }), node };
}

/** Accept, edit or reject one item's suggestion. */
function ItemDecision({ shelter, item, need }: { shelter: Shelter; item: SupplyItem; need: NeedRecord }) {
  const ops = useOpsActions();
  const [busy, setBusy] = useState(false);
  const reservations = useVillageStore((s) => s.reservations);
  const [editing, setEditing] = useState(false);
  const row = need.items[item];
  const [qty, setQty] = useState(String(row.approved ?? row.suggested));
  const fb = useFeedback();
  const decided = row.status === "ACCEPTED" || row.status === "EDITED";
  const allocated = reservations.some(
    (r) =>
      r.shelterId === shelter.id &&
      (r.status === "HELD" || r.status === "COLLECTED") &&
      r.item === (item === "BLANKET" ? "THERMAL_BLANKET" : "WINTER_COAT"),
  );

  const decide = async (d: NeedDecision) => {
    setBusy(true);
    const r = await ops.decideNeed(shelter.id, item, d);
    setBusy(false);
    fb.show(r.ok, r.message);
    return r;
  };

  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 0) {
      fb.show(false, "Enter a whole number of 0 or more.");
      return;
    }
    // Lowering an approval that already has stock on the way goes through the
    // route-change review instead of silently stranding the load.
    const outstanding = outstandingForItem(row).approved;
    if (decided && allocated && n - row.deliveredAgainstApproval < outstanding) {
      setBusy(true);
      const change = await ops.proposeDemandChange(shelter.id, item, n);
      setBusy(false);
      if (!change) fb.show(false, "Could not prepare a change for this quantity. Nothing was saved.");
      else if (change.status === "DISMISSED") await decide({ kind: "edit", quantity: n });
      else fb.show(true, "Stock is already allocated. Review the proposed change below before it takes effect.");
      setEditing(false);
      return;
    }
    const r = await decide({ kind: "edit", quantity: n });
    if (r.ok) setEditing(false);
  };

  return (
    <div>
      {editing ? (
        <form onSubmit={(e) => void submitEdit(e)} className="flex flex-wrap items-center gap-1.5">
          <label className="sr-only" htmlFor={`qty-${shelter.id}-${item}`}>
            Approved {SUPPLY_LABEL[item].many} for {shelter.name}
          </label>
          <input
            id={`qty-${shelter.id}-${item}`}
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="tap num h-8 w-20 rounded-md border border-line-strong bg-surface px-2 text-[14px] text-ink"
          />
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {row.status !== "ACCEPTED" && (
            <Button
              variant={row.status === "PENDING_REVIEW" ? "primary" : "secondary"}
              disabled={busy}
              onClick={() => void decide({ kind: "accept" })}
            >
              Accept {row.suggested}
            </Button>
          )}
          <Button onClick={() => setEditing(true)}>Edit</Button>
          {row.status !== "REJECTED" && (
            <Button variant="danger" disabled={busy} onClick={() => void decide({ kind: "reject" })}>
              Reject
            </Button>
          )}
        </div>
      )}
      {fb.node}
    </div>
  );
}

function RequirementTable({ shelter, need }: { shelter: Shelter; need: NeedRecord }) {
  const band = DEFAULT_DEMAND_POLICY.bands.find((b) => b.id === need.band);
  return (
    <div className="relative -mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[720px] text-[14px]">
        <caption className="sr-only">Tonight&apos;s requirement at {shelter.name}</caption>
        <thead>
          <tr className="text-left text-[12px] text-ink-3">
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Item
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              Per person
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              Required
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              At shelter
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              Suggested
            </th>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Decision
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">
              Outstanding
            </th>
            <th scope="col" className="py-1.5 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {SUPPLY_ITEMS.map((item) => {
            const row = need.items[item];
            const st = STATUS[row.status];
            const out = outstandingForItem(row);
            const changed = suggestionChangedSinceDecision(row);
            return (
              <tr key={item} className="border-t border-line align-top">
                <th scope="row" className="py-2 pr-3 text-left font-medium text-ink">
                  {itemName(item)}
                </th>
                <td className="num py-2 pr-3 text-right text-ink-2">{band?.perPerson[item] ?? "—"}</td>
                <td className="num py-2 pr-3 text-right text-ink">{row.required}</td>
                <td className="num py-2 pr-3 text-right text-ink">{row.existing}</td>
                <td className="num py-2 pr-3 text-right font-semibold text-ink">{row.suggested}</td>
                <td className="py-2 pr-3">
                  <StatusText tone={st.tone}>{st.label}</StatusText>
                  {row.approved !== null && row.status !== "REJECTED" && (
                    <span className="num block text-[13px] text-ink-3">
                      {row.approved} approved, {row.deliveredAgainstApproval} delivered
                    </span>
                  )}
                  {changed && (
                    <span className="block text-[13px] text-hold">
                      Suggestion is now {row.suggested} (was {row.suggestedAtDecision} when decided)
                    </span>
                  )}
                </td>
                <td className="num py-2 pr-3 text-right font-medium text-ink">
                  {out.approved}
                  {out.pending > 0 && (
                    <span className="block text-[12px] font-normal text-hold">{out.pending} pending</span>
                  )}
                </td>
                <td className="py-2">
                  <ItemDecision shelter={shelter} item={item} need={need} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[12px] text-ink-3">
        Required = occupancy ({need.occupancy}) × per person. Suggested = required − at shelter, never below 0.
        Decisions are kept when the forecast or counts change; a changed suggestion is flagged instead.
      </p>
    </div>
  );
}

function CountField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-[13px] text-ink-3">
      {label}
      <input
        id={id}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="tap num h-8 w-24 rounded-md border border-line-strong bg-surface px-2 text-[14px] text-ink"
      />
    </label>
  );
}

function CountsForm({ shelter }: { shelter: Shelter }) {
  const ops = useOpsActions();
  const [busy, setBusy] = useState(false);
  const [occ, setOcc] = useState(String(shelter.occupancy));
  const [b, setB] = useState(String(shelter.stock.BLANKET));
  const [j, setJ] = useState(String(shelter.stock.JACKET));
  const fb = useFeedback();
  return (
    <form
      onSubmit={(e) => {
        void (async () => {
          e.preventDefault();
          const [people, blankets, jackets] = [occ, b, j].map(Number) as [number, number, number];
          if ([people, blankets, jackets].some((n) => !Number.isInteger(n) || n < 0)) {
            fb.show(false, "Counts must be whole numbers of 0 or more.");
            return;
          }
          setBusy(true);
          const r = await ops.updateShelterCounts(shelter.id, people, { BLANKET: blankets, JACKET: jackets });
          setBusy(false);
          fb.show(r.ok, r.message);
        })();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <CountField id={`occ-${shelter.id}`} label="People tonight" value={occ} onChange={setOcc} />
        <CountField id={`b-${shelter.id}`} label="Blankets on hand" value={b} onChange={setB} />
        <CountField id={`j-${shelter.id}`} label="Jackets on hand" value={j} onChange={setJ} />
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Update counts"}
        </Button>
      </div>
      {fb.node}
      {shelter.stockVerifiedMinutesAgo !== undefined && (
        <p className="mt-1.5 text-[12px] text-ink-3">
          Stock last counted {shelter.stockVerifiedMinutesAgo} minutes before the sample scenario started.
        </p>
      )}
    </form>
  );
}

/**
 * Live only: the shelter manager (or an admin) sets the PIN volunteers enter
 * at handover. The API stores only a salted hash; the PIN is never shown again.
 */
function HandoverPinForm({ shelter }: { shelter: Shelter }) {
  const live = useVillageStore((s) => s.dataMode === "live");
  const user = useAuthUser();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const fb = useFeedback();
  const allowed =
    !!user &&
    (user.role === "PLATFORM_ADMIN" || (user.role === "SHELTER_MANAGER" && user.shelterIds.includes(shelter.id)));
  if (!live || !allowed) return null;
  return (
    <form
      onSubmit={(e) => {
        void (async () => {
          e.preventDefault();
          setBusy(true);
          const r = await setHandoverPinLive(shelter.id, pin.trim());
          setBusy(false);
          fb.show(r.ok, r.message);
          if (r.ok) setPin("");
        })();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor={`pin-${shelter.id}`} className="flex flex-col gap-1 text-[13px] text-ink-3">
          New handover PIN (4–8 digits)
          <input
            id={`pin-${shelter.id}`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            className="tap mono h-8 w-28 rounded-md border border-line-strong bg-surface px-2 text-[14px] text-ink"
          />
        </label>
        <Button type="submit" disabled={busy || pin.length < 4}>
          {busy ? "Saving…" : "Set PIN"}
        </Button>
      </div>
      {fb.node}
      <p className="mt-1.5 text-[12px] text-ink-3">
        Share it only with volunteers at the door. Blanket Run keeps a hash, so it can't show it again.
      </p>
    </form>
  );
}

function ChangeReview({ change }: { change: RouteChange }) {
  const ops = useOpsActions();
  const [busy, setBusy] = useState(false);
  const reservations = useVillageStore((s) => s.reservations);
  const fb = useFeedback();
  const p = change.plan;
  const label = SUPPLY_LABEL[change.item].many;
  const vanOf = (id: string) => reservations.find((r) => r.id === id)?.vehicleId ?? id;
  return (
    <div className="rounded-md border border-[color-mix(in_oklab,var(--change)_40%,var(--line))] bg-change-soft px-3 py-2.5">
      <p className="text-[14px] font-semibold text-ink">
        Proposed change: {label} approval {change.fromApproved} → {change.toApproved}
      </p>
      <p className="mt-0.5 text-[13px] text-ink-2">
        {p.allocated} already allocated against {p.newOutstanding} still needed, so {p.surplus} would be surplus.
        Nothing moves until you confirm.
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[13px] text-ink">
        {p.holdAdjustments.map((h) => (
          <li key={h.reservationId}>
            Reduce the uncollected hold <span className="mono">{h.reservationId}</span> from {h.fromQuantity} to{" "}
            {h.toQuantity}; the rest goes back on the shelf.
          </li>
        ))}
        {p.diversions.map((d) => (
          <li key={d.reservationId + d.toShelterId}>
            Divert {d.quantity} from van <span className="mono">{vanOf(d.reservationId)}</span> to {d.toShelterName} (
            {d.distanceKm.toFixed(1)} km straight-line from the original stop), which still needs them.
          </li>
        ))}
        {p.returnToCentre.map((r) => (
          <li key={r.reservationId}>
            Return {r.quantity} on van <span className="mono">{vanOf(r.reservationId)}</span> to its centre.
          </li>
        ))}
      </ul>
      {p.notifyVolunteers.length > 0 && (
        <p className="mt-1 text-[13px] text-ink-3">The affected volunteers are notified and must acknowledge.</p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              const r = await ops.confirmRouteChange(change.id);
              setBusy(false);
              fb.show(r.ok, r.message);
            })();
          }}
        >
          Confirm change (coordinator)
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => ops.dismissRouteChange(change.id)}>
          Keep the current plan
        </Button>
      </div>
      {fb.node}
    </div>
  );
}

function ShelterSection({ shelter }: { shelter: Shelter }) {
  const need = useVillageStore((s) => s.needs[shelter.id]);
  const changes = useVillageStore((s) => s.routeChanges);
  const tonight = useTonight();
  const night = tonight?.nights[shelter.id]?.[0];
  const open = changes.filter((c) => c.shelterId === shelter.id && c.status === "PROPOSED");
  const titleId = `shelter-${shelter.id}`;

  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-lg border border-line bg-surface">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[16px] font-medium text-ink">
            {shelter.name}
          </h2>
          <p className="text-[13px] text-ink-3">
            {[
              shelter.district,
              `${shelter.occupancy} people tonight`,
              shelter.capacity === null ? null : `${shelter.capacity} beds`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <UrgencyBadge urgency={shelterUrgency(shelter)} />
          <ShowInVillage entity={{ kind: "shelter", id: shelter.id }} />
        </div>
      </header>
      <div className="space-y-3 px-4 py-3">
        <p className="text-[14px] text-ink-2">{urgencyReason(shelter)}</p>
        {night && (
          <p className="text-[13px] text-ink-3">
            Night {fmtLocalWallClock(night.startLocal)} to {fmtLocalWallClock(night.endLocal)} (shelter time):{" "}
            {night.minTemperatureC === null ? (
              <span className="text-hold">not enough forecast data</span>
            ) : (
              <>
                forecast low <span className="num font-medium text-ink">{fmtTemp(night.minTemperatureC)}</span>
                {night.minAtLocal && <> around {night.minAtLocal.slice(11, 16)}</>}, {night.hoursWithData} of{" "}
                {night.expectedHours} hours with data.
              </>
            )}
          </p>
        )}
        {need ? (
          <RequirementTable shelter={shelter} need={need} />
        ) : (
          <p className="rounded-md bg-sunken px-3 py-2 text-[14px] text-ink-2">
            No suggestion tonight: the forecast is missing or too old. Approved requests stay as they are.
          </p>
        )}
        {open.map((c) => (
          <ChangeReview key={c.id} change={c} />
        ))}
        <CountsForm key={`${shelter.occupancy}:${shelter.stock.BLANKET}:${shelter.stock.JACKET}`} shelter={shelter} />
        <HandoverPinForm shelter={shelter} />
        {need && (
          <details>
            <summary className="tap inline-flex cursor-pointer items-center text-[14px] font-medium text-ink-2">
              History ({need.history.length})
            </summary>
            <ol className="mt-1.5 space-y-1 text-[13px]">
              {need.history.map((h, i) => (
                <li key={i} className="grid grid-cols-[4.5rem_1fr] gap-2">
                  <time className="mono text-ink-3" dateTime={h.at}>
                    {formatLocalTime(Date.parse(h.at))}
                  </time>
                  <span className="text-ink-2">
                    <span className="font-medium text-ink">{ACTION_LABEL[h.action] ?? h.action}</span>
                    {h.item && <> · {itemName(h.item)}</>}
                    {h.from !== undefined && h.to !== undefined && (
                      <>
                        {" "}
                        <span className="num">
                          {h.from ?? "—"} → {h.to ?? "—"}
                        </span>
                      </>
                    )}
                    <span className="text-ink-3"> · {h.actor}</span>
                    {h.note && <span className="block text-ink-3">{h.note}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </section>
  );
}

function SheltersPage() {
  const shelters = useVillageStore((s) => s.shelters);
  const status = useVillageStore((s) => s.opsStatus);
  const live = useVillageStore((s) => s.dataMode === "live");
  return (
    <div>
      <ViewHeader
        title="Shelters & demand"
        purpose="Tonight's requirement per shelter from the overnight low, what the shelter already has, and what it approved."
      />
      <SourceNotice>
        {live
          ? "Live demand. Blanket Run fetches the Open-Meteo forecast for each shelter every hour and suggests tonight's quantities; a shelter manager accepts, edits or rejects them."
          : "Uses a scripted sample forecast, not live weather. Signed in, Blanket Run uses the Open-Meteo forecast for each shelter, fetched every hour, with the same calculation shown here."}
      </SourceNotice>
      <div className="mb-5 space-y-3" data-tour="shelters-forecast">
        <ForecastProvenance />
        <ColdWaveAlert compact />
      </div>
      <div className="flex flex-col gap-5 xl:flex-row xl:gap-0">
        <div id="pending" className="min-w-0 flex-1 scroll-mt-20 space-y-5" data-tour="shelters-list">
          {status !== "ready" ? (
            <Panel title="Shelters">
              <p className="py-6 text-center text-[14px] text-ink-3">
                {status === "error" ? "Demand data could not be loaded." : "Loading tonight's demand…"}
              </p>
            </Panel>
          ) : (
            [...shelters].toSorted(byUrgency).map((s) => <ShelterSection key={s.id} shelter={s} />)
          )}
        </div>
        <WorkspacePanel
          id="shelters-supply"
          side="right"
          label="supply summary"
          width={400}
          breakpoint="xl"
          togglePosition="top"
          toggleTour="shelters-panel"
          className="pl-6"
        >
          <div className="space-y-5">
            <DemandSupplyPanel />
            <Panel id="register" title="Register a shelter">
              <p className="text-[14px] leading-relaxed text-ink-2">
                New shelters are registered by a platform administrator once accounts are connected. Each one needs a
                name, an address with a map location, its bed capacity, and the manager who will confirm deliveries.
              </p>
              <p className="mt-2 text-[13px] text-ink-3">
                {live ? (
                  <>
                    Administrators register shelters on the <Link to="/admin">Administration</Link> page.
                  </>
                ) : (
                  "Sign in as an administrator to register a shelter."
                )}
              </p>
            </Panel>
          </div>
        </WorkspacePanel>
      </div>
    </div>
  );
}
