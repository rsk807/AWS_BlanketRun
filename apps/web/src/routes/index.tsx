import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, ListChecks, PackagePlus, Truck } from "lucide-react";
import { useMemo, useState, type ComponentType } from "react";

import {
  BarChart,
  ChartFrame,
  ColumnChart,
  Legend,
  LineChart,
  SampleBadge,
  Segmented,
  type ChartState,
  type Series,
} from "@/components/dashboard/charts";
import { Lit, Panel, StatusText, figureClass, type Tone } from "@/components/dashboard/dashboard-ui";
import { ActivityList } from "@/components/hud/ActivityFeed";
import { ColdWaveAlert, DemandSupplyPanel, fmtTemp } from "@/components/ops/ops-ui";
import { LiveClock } from "@/components/ui/local-time";
import {
  deliveryPipeline,
  demandByNight,
  hourlyOutlook,
  inventoryMovement,
  nearestNeeds,
  shelterCoverage,
  stockByStage,
} from "@/lib/dashboard-data";
import { totalAvailable, useMinuteClock, useSupplyGap, useTonight } from "@/lib/ops-selectors";
import { byUrgency, shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { SupplyItem } from "@blanketrun/domain";

export const Route = createFileRoute("/")({
  head: () => pageHead("/", "Dashboard"),
  component: DashboardPage,
});

const S1 = "var(--series-1)";
const S2 = "var(--series-2)";
const S3 = "var(--series-3)";
/** Amber: only for series that are waiting on someone (held for pickup). */
const S4 = "var(--series-4)";

function useChartState(): ChartState {
  const status = useVillageStore((s) => s.opsStatus);
  return status === "error" ? "error" : status === "ready" ? "ready" : "loading";
}

/* ------------------------------------------------------------------ header */

function StatusBar() {
  const tonight = useTonight();
  const shelters = useVillageStore((s) => s.shelters);
  const status = useVillageStore((s) => s.opsStatus);
  const signedOut = useVillageStore((s) => s.liveSync?.state === "signed-out");
  const critical = shelters.filter((s) => shelterUrgency(s) === "CRITICAL").length;
  const updated = tonight ? new Date(tonight.retrievedAt) : null;
  const tone: Tone = status !== "ready" ? "neutral" : critical ? "short" : "ok";
  const word = signedOut
    ? "Signed out"
    : status !== "ready"
      ? "Loading"
      : critical
        ? `${critical} shelter${critical > 1 ? "s" : ""} critical`
        : "All shelters covered or in progress";
  return (
    <header data-tour="status" className="mb-6">
      <p className="eyebrow">Winter relief operations</p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="text-[28px] font-medium leading-tight text-ink">Tonight&apos;s operations</h1>
        <span className="flex items-baseline gap-2 text-[13px] text-ink-3">
          Your local time
          <LiveClock className="num text-[16px] font-medium text-ink" />
        </span>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] text-ink-2">
        <StatusText tone={tone} className="text-[14px]">
          {word}
        </StatusText>
        <span>
          Updated{" "}
          <span className="num text-ink">
            {updated ? updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
          </span>
        </span>
        <span className="inline-flex items-center gap-2">
          Tonight&apos;s low <span className="num font-medium text-ink">{tonight ? fmtTemp(tonight.minC) : "—"}</span>
          {tonight && (
            <SampleBadge>{tonight.source === "open-meteo" ? "Live forecast" : "Sample forecast"}</SampleBadge>
          )}
        </span>
      </p>
    </header>
  );
}

/** The single most important thing to act on right now. */
function TopException() {
  const shelters = useVillageStore((s) => s.shelters);
  const status = useVillageStore((s) => s.opsStatus);
  const gap = useSupplyGap();
  if (status !== "ready") return null;

  const critical = [...shelters].toSorted(byUrgency).find((s) => shelterUrgency(s) === "CRITICAL");
  const shortItem = gap && (["BLANKET", "JACKET"] as const).find((i) => gap[i].balanceIncludingPending < 0);

  let title: string | null = null;
  let detail = "";
  let to: "/shelters" | "/inventory" = "/shelters";
  if (critical) {
    title = `${critical.name} is critical tonight`;
    detail = urgencyReason(critical);
  } else if (gap && shortItem) {
    title = `Not enough ${shortItem === "BLANKET" ? "blankets" : "jackets"} at collection centres`;
    detail = `${Math.abs(gap[shortItem].balanceIncludingPending)} short against approved and pending demand`;
    to = "/inventory";
  }

  if (!title) {
    return (
      <div className="mb-6 flex items-center gap-2.5 rounded-lg border border-line bg-surface px-4 py-3 text-[14px] text-ink-2">
        <CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden />
        <span>No shelter is critical and free stock covers tonight&apos;s demand</span>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color-mix(in_oklab,var(--short)_30%,var(--line))] bg-short-soft px-4 py-3"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-short" aria-hidden />
        <div className="min-w-0">
          <p className="text-[16px] font-medium text-ink">{title}</p>
          <p className="text-[14px] text-ink-2">{detail}</p>
        </div>
      </div>
      <Link to={to} className="tap inline-flex items-center gap-1 text-[14px] font-medium text-short hover:underline">
        Act on it <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}

/* ----------------------------------------------------------- quick actions */

type QuickTo = "/" | "/map" | "/village" | "/inventory" | "/shelters" | "/volunteer" | "/concurrency";
type QuickAction = { label: string; to: QuickTo; hash?: string; icon?: ComponentType<{ className?: string }> };

/** The three things coordinators do most on a cold night. */
const PRIMARY_ACTIONS: QuickAction[] = [
  { label: "Add donation", to: "/inventory", hash: "add-donation", icon: PackagePlus },
  { label: "Review shelter demand", to: "/shelters", icon: ListChecks },
  { label: "Dispatch volunteer", to: "/volunteer", hash: "claim", icon: Truck },
];
const MORE_ACTIONS: QuickAction[] = [
  { label: "Process intake", to: "/inventory", hash: "intake", icon: ClipboardCheck },
  { label: "Approve requests", to: "/shelters", hash: "pending" },
  { label: "Register shelter", to: "/shelters", hash: "register" },
  { label: "Open Live Map", to: "/map" },
  { label: "Open 3D Village", to: "/village" },
  { label: "View Concurrency Lab", to: "/concurrency" },
];

function QuickActions() {
  return (
    <nav
      aria-label="Quick actions"
      data-tour="quick-actions"
      className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3"
    >
      <ul className="flex flex-wrap gap-2">
        {PRIMARY_ACTIONS.map(({ label, to, hash, icon: Icon }) => (
          <li key={label}>
            <Link
              to={to}
              hash={hash}
              className="tap inline-flex h-9 items-center gap-2 rounded-md border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink transition-colors hover:bg-sunken"
            >
              {Icon && <Icon className="size-4 text-ink-3" aria-hidden />}
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px]">
        {MORE_ACTIONS.map(({ label, to, hash }) => (
          <li key={label}>
            <Link
              to={to}
              hash={hash}
              className="tap inline-flex items-center text-ink-2 underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ------------------------------------------------------------------- KPIs */

function Kpi({
  label,
  value,
  sub,
  tone = "neutral",
  lead = false,
}: {
  label: string;
  value: string | number;
  sub: string;
  tone?: Tone;
  /** The four figures that answer "are we covered tonight?" */
  lead?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0",
        lead ? "rounded-lg border border-line bg-surface px-4 py-3 sm:px-5 sm:py-4" : "px-4 py-3",
      )}
    >
      <p className="flex items-center gap-2 truncate text-[13px] text-ink-3">
        {tone === "hold" && <Lit />}
        {label}
      </p>
      <p
        className={cn(
          "num font-semibold leading-none",
          lead ? "mt-2 text-[28px] sm:text-[32px]" : "mt-1.5 text-[20px]",
          figureClass(tone),
        )}
      >
        {value}
      </p>
      <p className={cn("text-[13px] text-ink-3", lead ? "mt-2" : "mt-1 truncate")}>{sub}</p>
    </div>
  );
}

function Kpis() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const reservations = useVillageStore((s) => s.reservations);
  const intake = useVillageStore((s) => s.intake);
  const status = useVillageStore((s) => s.opsStatus);
  const vehicles = useVillageStore((s) => s.vehicles);
  const signedOut = useVillageStore((s) => s.liveSync?.state === "signed-out");
  const gap = useSupplyGap();
  const ready = status === "ready" && gap;

  const free = totalAvailable(centres);
  const approved = gap ? gap.BLANKET.approvedOutstanding + gap.JACKET.approvedOutstanding : 0;
  const pending = gap ? gap.BLANKET.pendingSuggestions + gap.JACKET.pendingSuggestions : 0;
  const shortage = gap
    ? Math.max(0, -gap.BLANKET.balanceIncludingPending) + Math.max(0, -gap.JACKET.balanceIncludingPending)
    : 0;
  const held = centres.flatMap((c) => c.inventory).reduce((n, i) => n + i.reservedQty, 0);
  const holds = reservations.filter((r) => r.status === "HELD").length;
  const active =
    deliveries.filter((d) => d.status !== "DELIVERED").length +
    reservations.filter((r) => r.status === "COLLECTED").length;
  const waitingIntake = intake.filter((b) => b.status === "PENDING");
  const critical = shelters.filter((s) => shelterUrgency(s) === "CRITICAL").length;
  const lowStockCentres = centres.filter((c) => c.status === "LOW_STOCK").length;
  const people = shelters.reduce((n, s) => n + s.occupancy, 0);
  // Scheduled village runs and dispatch reservations are separate records, so adding them never double counts.
  const completed =
    deliveries.filter((d) => d.status === "DELIVERED").length +
    reservations.filter((r) => r.status === "DELIVERED").length;
  const dash = "—";

  return (
    <section aria-label="Key numbers" data-tour="kpis" className="mb-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi lead label="Blankets available" value={free.BLANKET} sub="Checked stock at all centres" />
        <Kpi lead label="Jackets available" value={free.JACKET} sub="Checked stock at all centres" />
        <Kpi
          lead
          label="Additional shortage"
          value={ready ? shortage : dash}
          sub="Not covered by free stock, incl. pending"
          tone={ready && shortage > 0 ? "short" : "neutral"}
        />
        <Kpi
          lead
          label="Critical shelters"
          value={`${critical} of ${shelters.length}`}
          sub="Need stock before tonight"
          tone={critical ? "short" : "neutral"}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-surface sm:grid-cols-4 [&>*]:border-line max-sm:[&>*:nth-child(odd)]:border-r max-sm:[&>*:nth-child(-n+6)]:border-b sm:[&>*:not(:nth-child(4n))]:border-r sm:[&>*:nth-child(-n+4)]:border-b">
        <Kpi
          label="Approved shelter demand"
          value={ready ? approved : dash}
          sub={ready ? `${pending} more awaiting review` : signedOut ? "Sign in to see" : "Calculating"}
        />
        <Kpi
          label="Reserved stock"
          value={held}
          sub={`${holds} hold${holds === 1 ? "" : "s"} awaiting pickup`}
          tone={held ? "hold" : "neutral"}
        />
        <Kpi label="Active deliveries" value={active} sub="Loading or on the road" />
        <Kpi
          label="Pending intake checks"
          value={waitingIntake.length}
          sub={`${waitingIntake.reduce((n, b) => n + b.quantity, 0)} items not yet available`}
          tone={waitingIntake.length ? "hold" : "neutral"}
        />
        <Kpi
          label="Active collection centres"
          value={centres.length}
          sub={centres.length === 0 ? "None yet" : lowStockCentres ? `${lowStockCentres} low on stock` : "All stocked"}
          tone={lowStockCentres ? "hold" : "neutral"}
        />
        <Kpi label="Active shelters" value={shelters.length} sub={`${people} people tonight`} />
        <Kpi label="Completed deliveries" value={completed} sub="Handed over this session" />
        <Kpi
          label="Vans in service"
          value={vehicles.length}
          sub={`${vehicles.reduce((n, v) => n + (v.freeSlots ?? v.capacitySlots), 0)} cargo slots free`}
        />
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- charts */

const ITEM_OPTIONS: { id: SupplyItem; label: string }[] = [
  { id: "BLANKET", label: "Blankets" },
  { id: "JACKET", label: "Jackets" },
];

function DemandSupplyChart() {
  const [item, setItem] = useState<SupplyItem>("BLANKET");
  const shelters = useVillageStore((s) => s.shelters);
  const needs = useVillageStore((s) => s.needs);
  const reservations = useVillageStore((s) => s.reservations);
  const state = useChartState();
  const rows = useMemo(
    () => shelterCoverage(shelters, needs, reservations, item).toSorted((a, b) => b.stillNeeded - a.stillNeeded),
    [shelters, needs, reservations, item],
  );
  const series: Series[] = [
    { key: "onHand", label: "On hand at the shelter", color: S1 },
    { key: "inbound", label: "Reserved and on the way", color: S2 },
  ];
  const noun = item === "BLANKET" ? "blankets" : "jackets";
  return (
    <ChartFrame
      tour="chart-demand"
      title="Tonight's demand against supply, by shelter"
      unit={`Number of ${noun}. The pale track is the full requirement; the gap is what is still needed.`}
      height={200}
      filters={<Segmented label="Item" options={ITEM_OPTIONS} value={item} onChange={setItem} />}
      legend={<Legend series={series} extra={<LegendTrack />} />}
      state={state === "ready" && rows.length === 0 ? "empty" : state}
      emptyText="No shelter has a demand calculation for tonight yet."
      table={{
        caption: `Tonight's ${noun} by shelter`,
        columns: ["Shelter", "Required", "On hand", "On the way", "Still needed"],
        rows: rows.map((r) => [r.name, r.required, r.onHand, r.inbound, r.stillNeeded]),
      }}
    >
      <BarChart
        unit={noun}
        series={series}
        targetLabel="Required tonight"
        rowHeight={56}
        barHeight={20}
        rows={rows.map((r) => ({ key: r.shelterId, label: r.name, values: [r.onHand, r.inbound], target: r.required }))}
        valueText={(r) => {
          const covered = r.values[0] + r.values[1];
          return `${covered} / ${r.target ?? covered}`;
        }}
      />
    </ChartFrame>
  );
}

function LegendTrack() {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 rounded-[3px] bg-series-muted" />
      Still needed (rest of the requirement)
    </li>
  );
}

type HoursFilter = "24" | "48" | "72";

function ForecastCharts() {
  const [hours, setHours] = useState<HoursFilter>("72");
  const forecasts = useVillageStore((s) => s.forecasts);
  const shelters = useVillageStore((s) => s.shelters);
  const tonight = useTonight();
  const now = useMinuteClock();
  const state = useChartState();
  const outlook = useMemo(() => hourlyOutlook(forecasts, now, Number(hours)), [forecasts, now, hours]);
  const nights = useMemo(() => demandByNight(shelters, tonight?.nights ?? {}), [shelters, tonight]);
  // Labelled "sample" only when a sample forecast is actually on screen.
  const live = tonight ? tonight.source === "open-meteo" : true;
  const tempSeries = [{ key: "temp", label: "Average across shelters", color: S1, values: outlook.values }];
  const demandSeries: Series[] = [
    { key: "blankets", label: "Blankets", color: S1 },
    { key: "jackets", label: "Jackets", color: S2 },
  ];
  return (
    <div data-tour="chart-forecast" className="grid gap-4 lg:grid-cols-2">
      <ChartFrame
        title="Forecast temperature"
        unit="°C, hourly, averaged across shelters. Dashed lines mark the demand bands."
        sample={live ? undefined : "Sample forecast"}
        filters={
          <Segmented
            label="Time range"
            options={[
              { id: "24", label: "24 h" },
              { id: "48", label: "48 h" },
              { id: "72", label: "72 h" },
            ]}
            value={hours}
            onChange={setHours}
          />
        }
        state={state === "ready" && outlook.values.length === 0 ? "empty" : state}
        emptyText="No forecast is available."
        table={{
          caption: "Hourly forecast temperature",
          columns: ["Hour", "°C"],
          rows: outlook.labels.map((l, i) => [`${i + 1}. ${l}`, outlook.values[i] ?? "—"]),
        }}
      >
        <LineChart
          unit="degrees Celsius"
          xLabels={outlook.labels}
          series={tempSeries}
          zeroBased={false}
          yFormat={(n) => `${n}°`}
          references={[
            { y: 15, label: "15 °C: 1 blanket each above" },
            { y: 8, label: "Below 8 °C: 2 blankets + jacket" },
          ]}
        />
      </ChartFrame>
      <ChartFrame
        title="Demand the forecast implies, by night"
        unit="Items needed across all shelters at today's headcount"
        sample={live ? undefined : "From sample forecast"}
        legend={<Legend series={demandSeries} />}
        state={state === "ready" && nights.length === 0 ? "empty" : state}
        emptyText="No upcoming nights in the forecast."
        table={{
          caption: "Items needed per night",
          columns: ["Night", "Low °C", "Blankets", "Jackets"],
          rows: nights.map((n) => [n.label, n.minC === null ? "—" : n.minC, n.blankets, n.jackets]),
        }}
      >
        <ColumnChart
          unit="items"
          categories={nights.map((n) => `${n.label} · ${n.minC === null ? "—" : `${n.minC.toFixed(0)}°`}`)}
          series={demandSeries}
          values={[nights.map((n) => n.blankets), nights.map((n) => n.jackets)]}
        />
      </ChartFrame>
    </div>
  );
}

function StockStageChart() {
  const centres = useVillageStore((s) => s.centres);
  const rows = useMemo(() => stockByStage(centres), [centres]);
  const series: Series[] = [
    { key: "available", label: "Available", color: S1 },
    { key: "held", label: "Held for pickup", color: S4 },
    { key: "collected", label: "On vans", color: S2 },
    { key: "delivered", label: "Delivered", color: S3 },
  ];
  return (
    <ChartFrame
      title="Stock by category and stage"
      unit="Items across all collection centres"
      legend={<Legend series={series} />}
      state={rows.length === 0 ? "empty" : "ready"}
      emptyText="No stock recorded at any centre."
      height={150}
      table={{
        caption: "Stock by category and stage",
        columns: ["Item", "Available", "Held", "On vans", "Delivered"],
        rows: rows.map((r) => [r.label, r.available, r.held, r.collected, r.delivered]),
      }}
    >
      <BarChart
        unit="items"
        series={series}
        rows={rows.map((r) => ({
          key: r.key,
          label: r.label,
          values: [r.available, r.held, r.collected, r.delivered],
        }))}
      />
    </ChartFrame>
  );
}

/** Four stage counts. Small whole numbers read better as figures than as bars. */
function DeliveryCounts() {
  const reservations = useVillageStore((s) => s.reservations);
  const deliveries = useVillageStore((s) => s.deliveries);
  const rows = useMemo(() => deliveryPipeline(reservations, deliveries), [reservations, deliveries]);
  const total = rows.reduce((n, r) => n + r.count, 0);
  return (
    <Panel id="delivery-status" title="Delivery status" meta={<span>This session</span>}>
      {total === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">
          No deliveries yet. Reserve stock for a run to start one.
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 py-1">
          {rows.map((r) => (
            <div key={r.key} className="min-w-0">
              <dt className="flex items-center gap-2 truncate text-[13px] text-ink-3">
                {r.key === "held" && r.count > 0 && <Lit />}
                {r.label}
              </dt>
              <dd className="num mt-1 text-[24px] font-semibold leading-none text-ink">{r.count}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

type DaysFilter = "7" | "14";

function MovementChart() {
  const [days, setDays] = useState<DaysFilter>("14");
  const intake = useVillageStore((s) => s.intake);
  const reservations = useVillageStore((s) => s.reservations);
  const liveData = useVillageStore((s) => s.dataMode === "live");
  const m = useMemo(
    () => inventoryMovement(intake, reservations, Number(days), liveData),
    [intake, reservations, days, liveData],
  );
  const series = [
    { key: "in", label: "Received (passed checks)", color: S1, values: m.received },
    { key: "out", label: "Delivered to shelters", color: S2, values: m.delivered },
  ];
  return (
    <ChartFrame
      title="Inventory movement over time"
      unit={`Items per completed day. So far this session: ${m.today.received} received, ${m.today.delivered} delivered.`}
      sample={liveData ? undefined : "Sample history"}
      state={liveData ? "empty" : "ready"}
      emptyText="Daily history isn't kept yet. The totals above count what this session has seen."
      filters={
        <Segmented
          label="Time range"
          options={[
            { id: "7", label: "7 days" },
            { id: "14", label: "14 days" },
          ]}
          value={days}
          onChange={setDays}
        />
      }
      legend={<Legend series={series} />}
      table={{
        caption: "Items received and delivered per day",
        columns: ["Day", "Received", "Delivered"],
        rows: m.labels.map((l, i) => [l, m.received[i] ?? 0, m.delivered[i] ?? 0]),
      }}
    >
      <LineChart unit="items per day" xLabels={m.labels} series={series} />
    </ChartFrame>
  );
}

/* -------------------------------------------------------------- priorities */

function Priorities() {
  const shelters = useVillageStore((s) => s.shelters);
  const needs = useVillageStore((s) => s.needs);
  const intake = useVillageStore((s) => s.intake);
  const reservations = useVillageStore((s) => s.reservations);
  const gap = useSupplyGap();

  const items: { tone: Tone; text: string; detail: string; to: QuickTo; hash?: string; tag: string }[] = [];
  for (const s of [...shelters].toSorted(byUrgency)) {
    const u = shelterUrgency(s);
    if (u === "CRITICAL" || u === "HIGH")
      items.push({
        tone: u === "CRITICAL" ? "short" : "hold",
        text: s.name,
        detail: urgencyReason(s),
        to: "/shelters",
        tag: u === "CRITICAL" ? "Critical" : "High",
      });
  }
  if (gap)
    for (const item of ["BLANKET", "JACKET"] as const) {
      const bal = gap[item].balanceIncludingPending;
      if (bal < 0)
        items.push({
          tone: "short",
          text: `Low ${item === "BLANKET" ? "blanket" : "jacket"} stock`,
          detail: `${Math.abs(bal)} short across centres against approved and pending demand`,
          to: "/inventory",
          tag: "Stock",
        });
    }
  const pendingShelters = Object.values(nearestNeeds(needs)).filter((n) =>
    Object.values(n.items).some((i) => i.status === "PENDING_REVIEW" && i.suggested > 0),
  ).length;
  if (pendingShelters)
    items.push({
      tone: "hold",
      text: `${pendingShelters} demand suggestion${pendingShelters > 1 ? "s" : ""} to review`,
      detail: "Shelters accept, edit or reject tonight's suggestion",
      to: "/shelters",
      hash: "pending",
      tag: "Review",
    });
  const waiting = intake.filter((b) => b.status === "PENDING").length;
  if (waiting)
    items.push({
      tone: "hold",
      text: `${waiting} donation batch${waiting > 1 ? "es" : ""} awaiting intake`,
      detail: "Checked items become available to claim",
      to: "/inventory",
      hash: "intake",
      tag: "Intake",
    });
  const moving = reservations.filter((r) => r.status === "COLLECTED").length;
  if (moving)
    items.push({
      tone: "route",
      text: `${moving} load${moving > 1 ? "s" : ""} on the way`,
      detail: "Awaiting PIN handover at the shelter",
      to: "/volunteer",
      hash: "runs",
      tag: "Delivery",
    });

  return (
    <Panel id="priorities" title="Needs attention" meta={<span>Sorted by urgency</span>}>
      <div data-tour="priorities">
        {items.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-ink-3">Nothing needs attention right now</p>
        ) : (
          <ul className="-my-1 divide-y divide-line">
            {items.slice(0, 7).map((i) => (
              <li key={i.text}>
                <Link to={i.to} hash={i.hash} className="tap group flex items-start gap-3 py-2.5 hover:bg-sunken/60">
                  <StatusText tone={i.tone} className="mt-0.5 w-20 shrink-0 text-[13px]">
                    {i.tag}
                  </StatusText>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-ink">{i.text}</span>
                    <span className="block text-[13px] leading-snug text-ink-3">{i.detail}</span>
                  </span>
                  <ArrowRight
                    className="mt-1 size-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/* -------------------------------------------------------------------- page */

function DashboardPage() {
  const liveFooter = useVillageStore((s) => s.dataMode === "live");
  return (
    <div>
      <StatusBar />
      <TopException />
      <QuickActions />
      <Kpis />
      <div className="mb-6">
        <ColdWaveAlert />
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <DemandSupplyChart />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Priorities />
        </div>
        <div className="min-w-0 lg:col-span-12">
          <ForecastCharts />
        </div>
        <div className="min-w-0 lg:col-span-8">
          <StockStageChart />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <DeliveryCounts />
        </div>
        <div className="min-w-0 lg:col-span-8">
          <DemandSupplyPanel />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Panel
            id="recent"
            title="Recent activity"
            meta={
              <Link to="/activity" className="font-medium text-route hover:underline">
                All activity
              </Link>
            }
          >
            <ActivityList limit={6} />
          </Panel>
        </div>
        <div className="min-w-0 lg:col-span-12">
          <MovementChart />
        </div>
      </div>
      {!liveFooter && (
        <p className="mt-6 text-[13px] text-ink-3">
          Interactive demonstration: illustrative data and a scripted forecast, run through the same demand engine as
          live operations. Nothing here is a real shelter, person or delivery.
        </p>
      )}
    </div>
  );
}
