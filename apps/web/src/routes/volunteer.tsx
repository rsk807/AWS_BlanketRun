import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  Avatar,
  Bar,
  Button,
  Metric,
  MetricStrip,
  Panel,
  PhaseBadge,
  ShowInVillage,
  SourceNotice,
  StatusText,
  TONE_TEXT,
  UrgencyBadge,
  ViewHeader,
  type Tone,
} from "@/components/dashboard/dashboard-ui";
import { ITEM_LABEL } from "@/components/hud/hud-utils";
import { WorkspacePanel } from "@/components/layout/WorkspacePanel";
import { SAMPLE_HANDOVER_PINS, SHELTER_STAFF, VEHICLES } from "@/data/initial-village";
import { formatLocalTime } from "@/lib/local-clock";
import { byUrgency, shelterUrgency, shortfall } from "@/lib/shelter-status";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { ITEM_TYPE_LABEL } from "@/store/operations";
import { useVillageStore } from "@/store/village-store";

import type { ItemType, Volunteer } from "@/types/domain";
import type { Reservation } from "@blanketrun/domain";

export const Route = createFileRoute("/volunteer")({
  head: () =>
    pageHead(
      "/volunteer",
      "Volunteers & dispatch",
      "Claim stock, collect it, and hand it over at shelters with a PIN.",
    ),
  component: VolunteerPage,
});

const STATUS_TONE: Record<Reservation["status"], { tone: Tone; label: string }> = {
  HELD: { tone: "hold", label: "Held for pickup" },
  COLLECTED: { tone: "route", label: "On the van" },
  DELIVERED: { tone: "ok", label: "Delivered" },
  RELEASED: { tone: "neutral", label: "Released" },
  CANCELLED: { tone: "neutral", label: "Cancelled" },
};

const newRequestId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random()}`;

/** Ticking clock; null on the server and during hydration so markup matches. */
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function Countdown({ until }: { until: number }) {
  const now = useNow();
  if (now === null) return <span className="num text-hold">15 min hold</span>;
  const left = Math.max(0, until - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <span className={cn("num", left < 120000 ? "text-short" : "text-hold")}>
      {left === 0 ? "expiring" : `${m}:${String(s).padStart(2, "0")} left`}
    </span>
  );
}

const field = "tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[13.5px] text-ink";

/** Claim stock for a run. Retries reuse the request id, so a double tap never double-reserves. */
function ClaimForm() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const claimStock = useVillageStore((s) => s.claimStock);
  const onShift = volunteers.filter((v) => v.onShift);
  const [volunteerId, setVolunteerId] = useState(onShift[0]?.id ?? "");
  const [centreId, setCentreId] = useState(centres[0]?.id ?? "");
  const [item, setItem] = useState<ItemType>("THERMAL_BLANKET");
  const [qty, setQty] = useState("10");
  const [shelterId, setShelterId] = useState(shelters[0]?.id ?? "");
  const [vehicleId, setVehicleId] = useState(VEHICLES[0]?.id ?? "");
  // Generated after hydration: a random id in the server HTML would never match.
  const [requestId, setRequestId] = useState("");
  useEffect(() => setRequestId(newRequestId()), []);
  const [result, setResult] = useState<{ tone: Tone; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const centre = centres.find((c) => c.id === centreId);
  const available = centre?.inventory.find((i) => i.itemType === item)?.availableQty ?? 0;

  const submit = () => {
    setBusy(true);
    // The store answers like the API would: 201 reserved, 200 duplicate, 409 or 400.
    const r = claimStock({
      requestId,
      centreId,
      item,
      quantity: Number(qty),
      volunteerId,
      shelterId,
      vehicleId: vehicleId || undefined,
    });
    setBusy(false);
    if (r.kind === "reserved") {
      setResult({ tone: "ok", text: `Reserved (201). Collect within 15 minutes or the hold is released.` });
      setRequestId(newRequestId());
    } else if (r.kind === "duplicate") {
      setResult({ tone: "route", text: "Already reserved by this request (200). Nothing new was held." });
      setRequestId(newRequestId());
    } else if (r.kind === "conflict") {
      setResult({ tone: "short", text: `Not reserved (409): only ${r.available} available now. Nothing was held.` });
    } else {
      setResult({ tone: "short", text: `Not reserved (400): ${r.reason}` });
    }
  };

  const label = (id: string, text: string, control: ReactNode) => (
    <label htmlFor={id} className="flex min-w-0 flex-col gap-1 text-[12.5px] text-ink-3">
      {text}
      {control}
    </label>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      aria-describedby="claim-help"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {label(
          "claim-vol",
          "Volunteer",
          <select id="claim-vol" value={volunteerId} onChange={(e) => setVolunteerId(e.target.value)} className={field}>
            {onShift.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>,
        )}
        {label(
          "claim-centre",
          "From centre",
          <select id="claim-centre" value={centreId} onChange={(e) => setCentreId(e.target.value)} className={field}>
            {centres.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>,
        )}
        {label(
          "claim-item",
          `Item (${available} available)`,
          <select id="claim-item" value={item} onChange={(e) => setItem(e.target.value as ItemType)} className={field}>
            {(centre?.inventory ?? []).map((i) => (
              <option key={i.itemType} value={i.itemType}>
                {ITEM_TYPE_LABEL[i.itemType]}
              </option>
            ))}
          </select>,
        )}
        {label(
          "claim-qty",
          "Quantity",
          <input
            id="claim-qty"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className={cn(field, "num")}
          />,
        )}
        {label(
          "claim-shelter",
          "For shelter",
          <select id="claim-shelter" value={shelterId} onChange={(e) => setShelterId(e.target.value)} className={field}>
            {shelters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>,
        )}
        {label(
          "claim-van",
          "Van",
          <select id="claim-van" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={field}>
            {VEHICLES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} ({v.capacitySlots} slots)
              </option>
            ))}
          </select>,
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={busy || !volunteerId || !requestId}>
          {busy ? "Reserving…" : "Reserve stock"}
        </Button>
        <span id="claim-help" className="text-[12px] text-ink-3">
          Request <span className="mono">{requestId ? requestId.slice(0, 8) : "…"}</span> · resubmitting reuses it, so a
          retry never reserves twice.
        </span>
      </div>
      {result && (
        <p
          role={result.tone === "short" ? "alert" : "status"}
          className={cn("mt-2 text-[13.5px] font-semibold", TONE_TEXT[result.tone])}
        >
          {result.text}
        </p>
      )}
    </form>
  );
}

/**
 * One reservation. Errors show on the row; successes are reported by the
 * parent, because a delivered or cancelled reservation leaves the active list
 * (and its row) at the same moment.
 */
function ReservationRow({ r, onSuccess }: { r: Reservation; onSuccess: (message: string) => void }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const collect = useVillageStore((s) => s.collect);
  const deliver = useVillageStore((s) => s.deliver);
  const cancel = useVillageStore((s) => s.cancelReservation);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const st = STATUS_TONE[r.status];
  const centre = centres.find((c) => c.id === r.centreId)?.name ?? r.centreId;
  const toCentre = r.shelterId.startsWith("return:");
  const shelter = toCentre ? `back to ${centre}` : (shelters.find((s) => s.id === r.shelterId)?.name ?? r.shelterId);
  const vol = volunteers.find((v) => v.id === r.volunteerId)?.name ?? r.volunteerId;
  const show = (x: { ok: boolean; message: string }) => {
    if (x.ok) {
      setMsg(null);
      onSuccess(x.message);
    } else setMsg({ ok: false, text: x.message });
  };

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[14px] font-semibold text-ink">
          {r.quantity} {ITEM_LABEL[r.item as ItemType] ?? r.item} · {centre} → {shelter}
        </p>
        <StatusText tone={st.tone}>
          {st.label}
          {r.status === "HELD" && (
            <>
              {" "}
              · <Countdown until={r.expiresAt} />
            </>
          )}
        </StatusText>
      </div>
      <p className="text-[12.5px] text-ink-3">
        {vol}
        {r.vehicleId && (
          <>
            {" "}
            · van <span className="mono">{r.vehicleId}</span>
          </>
        )}{" "}
        · <span className="mono">{r.id}</span>
        {r.releaseReason && <> · released: {r.releaseReason.toLowerCase()}</>}
      </p>
      {r.status === "HELD" && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button variant="primary" onClick={() => show(collect(r.id))}>
            Mark collected
          </Button>
          <Button variant="danger" onClick={() => show(cancel(r.id))}>
            Cancel hold
          </Button>
        </div>
      )}
      {r.status === "COLLECTED" && !toCentre && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            show(deliver(r.id, pin.trim()));
            setPin("");
          }}
        >
          <label htmlFor={`pin-${r.id}`} className="flex flex-col gap-1 text-[12.5px] text-ink-3">
            Shelter handover PIN
            <input
              id={`pin-${r.id}`}
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className={cn(field, "mono w-28")}
            />
          </label>
          <Button type="submit" variant="primary" disabled={pin.trim().length < 4}>
            Confirm handover
          </Button>
        </form>
      )}
      {msg && (
        <p
          role={msg.ok ? "status" : "alert"}
          className={cn("mt-1.5 text-[13px] font-semibold", msg.ok ? "text-ok" : "text-short")}
        >
          {msg.text}
        </p>
      )}
    </li>
  );
}

function Notices() {
  const notices = useVillageStore((s) => s.notices);
  const volunteers = useVillageStore((s) => s.volunteers);
  const ack = useVillageStore((s) => s.acknowledgeNotice);
  const open = notices.filter((n) => !n.acknowledged);
  return (
    <Panel id="notices" tour="volunteer-notices" title="Notices for volunteers" meta={`${open.length} open`}>
      {notices.length === 0 ? (
        <p className="py-3 text-center text-[13.5px] text-ink-3">No notices. Changes to a run appear here.</p>
      ) : (
        <ul className="-my-1 divide-y divide-line">
          {notices.map((n) => (
            <li key={n.id} className="py-2.5">
              <p className={cn("text-[13.5px]", n.acknowledged ? "text-ink-3" : "font-semibold text-ink")}>
                {n.message}
              </p>
              <div className="mt-1 flex items-center justify-between gap-2 text-[12.5px] text-ink-3">
                <span>
                  {volunteers.find((v) => v.id === n.volunteerId)?.name} ·{" "}
                  <time className="mono" dateTime={new Date(n.at).toISOString()}>
                    {formatLocalTime(n.at)}
                  </time>
                </span>
                {n.acknowledged ? (
                  <StatusText tone="ok">Acknowledged</StatusText>
                ) : (
                  <Button onClick={() => ack(n.id)}>Acknowledge</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Paper manifest of what is on each van, for drivers without a phone signal. */
function Manifest({ reservations }: { reservations: Reservation[] }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const active = reservations.filter((r) => r.status === "HELD" || r.status === "COLLECTED");
  return (
    <section className="print-only print-manifest" aria-hidden>
      <h2>Blanket Run delivery manifest</h2>
      <table>
        <thead>
          <tr>
            <th>Van</th>
            <th>Volunteer</th>
            <th>Load</th>
            <th>From</th>
            <th>To</th>
            <th>Status</th>
            <th>Received (sign)</th>
          </tr>
        </thead>
        <tbody>
          {active.map((r) => (
            <tr key={r.id}>
              <td>{r.vehicleId ?? "—"}</td>
              <td>{volunteers.find((v) => v.id === r.volunteerId)?.name}</td>
              <td>
                {r.quantity} {ITEM_LABEL[r.item as ItemType] ?? r.item}
              </td>
              <td>{centres.find((c) => c.id === r.centreId)?.name}</td>
              <td>{shelters.find((s) => s.id === r.shelterId)?.name ?? "Return to centre"}</td>
              <td>{STATUS_TONE[r.status].label}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function VolunteerCard({ volunteer }: { volunteer: Volunteer }) {
  const deliveries = useVillageStore((s) => s.deliveries);
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const activity = useVillageStore((s) => s.peopleStatus[volunteer.id]);
  const simStatus = useVillageStore((s) => s.simStatus);

  const runs = deliveries.filter((d) => d.volunteerId === volunteer.id);
  const current = runs.find((d) => d.status !== "DELIVERED") ?? runs[0];
  const completed = runs.filter((d) => d.status === "DELIVERED");
  const stationed = shelters.find((s) => s.id === volunteer.stationedAtShelterId);
  const centre = centres.find((c) => c.id === (current?.centreId ?? volunteer.assignedCentreId));
  const status = current ? simStatus[current.id] : undefined;
  const progress = Math.round((status?.progress ?? 0) * 100);

  return (
    <article className="flex flex-col rounded-lg border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <Avatar name={volunteer.name} color={volunteer.coatColor} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate text-[15px] font-bold text-ink">{volunteer.name}</h3>
            <ShowInVillage
              entity={{ kind: "volunteer", id: volunteer.id }}
              label={`Show ${volunteer.name} in the 3D village`}
            />
          </div>
          <p className="text-[13px] text-ink-3">{volunteer.role}</p>
        </div>
      </div>
      <p className="mt-2.5 flex items-center gap-2 text-[13px]">
        <StatusText tone={volunteer.onShift ? "ok" : "neutral"}>
          {volunteer.onShift ? "On shift" : "Off shift"}
        </StatusText>
        <span className="truncate text-ink-2">{activity?.label ?? "Starting shift"}</span>
      </p>
      <div className="mt-2.5 flex-1 rounded-md bg-sunken px-3 py-2.5 text-[13px]">
        {current ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">{current.vehicleLabel}</span>
              <PhaseBadge phase={status?.phase ?? "waiting"} />
            </div>
            <p className="mt-1 text-ink-2">
              {current.quantity} {ITEM_LABEL[current.itemType]}: {centre?.name} →{" "}
              {shelters.find((s) => s.id === current.shelterId)?.name}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Bar value={progress} tone="hold" label={`${current.vehicleLabel} progress`} />
              <span className="num w-8 text-right text-ink-3">{progress}%</span>
            </div>
          </>
        ) : stationed ? (
          <p className="text-ink-2">Stationed at {stationed.name}; receives deliveries on site.</p>
        ) : (
          <p className="text-ink-3">No assignment yet.</p>
        )}
      </div>
      <p className="mt-2 text-[12.5px] text-ink-3">
        {completed.length} {completed.length === 1 ? "run" : "runs"} completed this session
      </p>
    </article>
  );
}

function VolunteerPage() {
  const volunteers = useVillageStore((s) => s.volunteers);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const reservations = useVillageStore((s) => s.reservations);
  const simStatus = useVillageStore((s) => s.simStatus);
  const peopleStatus = useVillageStore((s) => s.peopleStatus);
  const [showClosed, setShowClosed] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const onShift = volunteers.filter((v) => v.onShift);
  const driving = volunteers.filter((v) => peopleStatus[v.id]?.state === "driving").length;
  const held = reservations.filter((r) => r.status === "HELD");
  const collected = reservations.filter((r) => r.status === "COLLECTED");
  const listed = reservations.filter((r) => showClosed || r.status === "HELD" || r.status === "COLLECTED");

  return (
    <div>
      <ViewHeader
        title="Volunteers & dispatch"
        purpose="Claim stock for a run, collect it, and hand it over at the shelter with its PIN."
        actions={
          <Button onClick={() => window.print()} className="no-print">
            <Printer className="size-3.5" aria-hidden /> Print manifest
          </Button>
        }
      />
      <SourceNotice>
        Sample roster and PINs (Pinecrest {SAMPLE_HANDOVER_PINS.pinecrest}, Cedarvale {SAMPLE_HANDOVER_PINS.cedarvale},
        Frostbrook {SAMPLE_HANDOVER_PINS.frostbrook}). In a real deployment only the shelter would know its PIN and the
        server would store only a hash.
      </SourceNotice>
      <MetricStrip>
        <Metric label="On shift" value={onShift.length} sub={`of ${volunteers.length} volunteers`} />
        <Metric label="Driving now" value={driving} sub="In a delivery van" tone="route" />
        <Metric
          label="Holds awaiting pickup"
          value={held.length}
          sub="Released after 15 minutes"
          tone={held.length ? "hold" : "neutral"}
        />
        <Metric label="Loads on vans" value={collected.length} sub="Awaiting PIN handover" tone="route" />
      </MetricStrip>

      <div className="flex flex-col gap-5 xl:flex-row xl:gap-0">
        <div className="min-w-0 flex-1 space-y-5">
          <Panel id="claim" tour="volunteer-claim" title="Reserve stock for a run">
            <ClaimForm />
          </Panel>
          <Panel
            id="runs"
            tour="volunteer-runs"
            title="Reservations"
            meta={
              <label className="tap inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showClosed}
                  onChange={() => setShowClosed((v) => !v)}
                  className="size-3.5"
                />
                Show finished
              </label>
            }
          >
            <p role="status" className="text-[13px] font-semibold text-ok empty:hidden">
              {lastResult}
            </p>
            {listed.length === 0 ? (
              <p className="py-3 text-center text-[13.5px] text-ink-3">No active reservations.</p>
            ) : (
              <ul className={cn("divide-y divide-line", lastResult ? "-mb-3" : "-my-3")}>
                {listed.map((r) => (
                  <ReservationRow key={r.id} r={r} onSuccess={setLastResult} />
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <WorkspacePanel
          id="volunteer-coordination"
          side="right"
          label="notices and coordination"
          width={460}
          breakpoint="xl"
          togglePosition="top"
          className="pl-6"
        >
          <div className="space-y-5">
            <Notices />
            <Panel id="coordination" title="Shelter coordination" meta="On site and inbound">
              <div className="space-y-3.5">
                {[...shelters].toSorted(byUrgency).map((s) => {
                  const liaison = volunteers.find((v) => v.stationedAtShelterId === s.id);
                  const staff = SHELTER_STAFF.some((m) => m.shelterId === s.id);
                  const inbound = deliveries.filter((d) => d.shelterId === s.id);
                  const open = s.demands.filter((d) => shortfall(d) > 0);
                  return (
                    <div key={s.id} className="border-b border-line pb-3 last:border-0 last:pb-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[14px] font-semibold text-ink">{s.name}</p>
                        <UrgencyBadge urgency={shelterUrgency(s)} />
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-ink-3">
                        On site:{" "}
                        <span className="text-ink-2">
                          {liaison
                            ? `${liaison.name} (${liaison.role.toLowerCase()})`
                            : staff
                              ? "Shelter staff"
                              : "Nobody assigned"}
                        </span>
                      </p>
                      {inbound.map((d) => (
                        <div key={d.id} className="mt-1 flex items-center justify-between gap-2 text-[13px]">
                          <span className="text-ink-2">
                            {d.vehicleLabel} · <span className="text-ink-3">{d.volunteerName}</span>
                          </span>
                          <PhaseBadge phase={simStatus[d.id]?.phase ?? "waiting"} />
                        </div>
                      ))}
                      <p className="mt-1 text-[12.5px] text-ink-3">
                        {open.length === 0
                          ? "All approved supplies received."
                          : `Still needs ${open.map((d) => `${shortfall(d)} ${d.label.toLowerCase()}`).join(", ")}.`}
                      </p>
                    </div>
                  );
                })}
              </div>
            </Panel>
          </div>
        </WorkspacePanel>
      </div>

      <h2 className="mb-2.5 mt-6 text-[15px] font-bold text-ink">Roster</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {volunteers.map((v) => (
          <VolunteerCard key={v.id} volunteer={v} />
        ))}
      </div>
      <Manifest reservations={reservations} />
    </div>
  );
}
