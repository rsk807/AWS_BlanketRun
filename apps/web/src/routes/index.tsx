import { Link, createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  HandHeart,
  Home,
  ListChecks,
  Map as MapIcon,
  Mountain,
  PackagePlus,
  Truck,
} from "lucide-react";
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
import { Panel, StatusText, TONE_TEXT, type Tone } from "@/components/dashboard/dashboard-ui";
import { ActivityList } from "@/components/hud/ActivityFeed";
import { ColdWaveAlert, DemandSupplyPanel, fmtTemp } from "@/components/ops/ops-ui";
import { LiveClock } from "@/components/ui/local-time";
import {
  deliveryPipeline,
  demandByDistrict,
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
  const critical = shelters.filter((s) => shelterUrgency(s) === "CRITICAL").length;
  const updated = tonight ? new Date(tonight.retrievedAt) : null;
  const tone: Tone = status !== "ready" ? "neutral" : critical ? "short" : "ok";
  const word =
    status !== "ready"
      ? "Loading"
      : critical
        ? `${critical} shelter${critical > 1 ? "s" : ""} critical`
        : "All shelters covered or in progress";
  return (
    <header data-tour="status" className="mb-5">
      <p className="eyebrow">Winter relief operations</p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="text-[clamp(1.7rem,2.6vw,2.15rem)] font-semibold leading-tight tracking-[-0.025em] text-ink">
          Tonight&apos;s operations
        </h1>
        <span className="flex items-baseline gap-2 text-[13px] text-ink-3">
          Your local time
          <LiveClock className="num text-[15px] font-semibold text-ink" />
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13.5px]">
        <span className="inline-flex items-center rounded-full border border-line bg-surface px-3 py-1">
          <StatusText tone={tone} className="text-[13.5px]">
            {word}
          </StatusText>
        </span>
        <span className="mono inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-[12.5px] text-ink-2">
          UPDATED {updated ? updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
        </span>
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-ink-2">
          Tonight&apos;s low <span className="num font-semibold text-ink">{tonight ? fmtTemp(tonight.minC) : "—"}</span>
          <SampleBadge>{tonight?.source === "open-meteo" ? "Live forecast" : "Sample forecast"}</SampleBadge>
        </span>
      </div>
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
    detail = `${Math.abs(gap[shortItem].balanceIncludingPending)} short against approved and pending demand.`;
    to = "/inventory";
  }

  if (!title) {
    return (
      <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-line bg-ok-soft px-4 py-3 text-[14px] text-ok">
        <CheckCircle2 className="size-4 shrink-0" aria-hidden />
        <span className="font-semibold">No shelter is critical and free stock covers tonight&apos;s demand.</span>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color-mix(in_oklab,var(--short)_35%,var(--line))] bg-short-soft px-4 py-3"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-short" aria-hidden />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">{title}</p>
          <p className="text-[14px] text-ink-2">{detail}</p>
        </div>
      </div>
      <Link to={to} className="tap inline-flex items-center gap-1 text-[14px] font-semibold text-short hover:underline">
        Act on it <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}

/* ----------------------------------------------------------- quick actions */

type QuickTo = "/" | "/map" | "/village" | "/inventory" | "/shelters" | "/volunteer" | "/concurrency";
const QUICK_ACTIONS: {
  label: string;
  hint: string;
  to: QuickTo;
  hash?: string;
  icon: ComponentType<{ className?: string }>;
}[] = [
  { label: "Register shelter", hint: "Shelters & demand", to: "/shelters", hash: "register", icon: Home },
  { label: "Add donation", hint: "Log a batch at a centre", to: "/inventory", hash: "add-donation", icon: PackagePlus },
  { label: "Process intake", hint: "Check waiting donations", to: "/inventory", hash: "intake", icon: ClipboardCheck },
  { label: "Review shelter demand", hint: "Tonight's suggestions", to: "/shelters", icon: ListChecks },
  { label: "Approve requests", hint: "Pending shelter reviews", to: "/shelters", hash: "pending", icon: CheckCircle2 },
  { label: "Dispatch volunteer", hint: "Reserve stock for a run", to: "/volunteer", hash: "claim", icon: Truck },
  { label: "Open Live Map", hint: "Places and planned routes", to: "/map", icon: MapIcon },
  { label: "Open 3D Village", hint: "Full-screen village", to: "/village", icon: Mountain },
  { label: "View Concurrency Lab", hint: "Why stock is never oversold", to: "/concurrency", icon: FlaskConical },
];

function QuickActions() {
  return (
    <nav aria-label="Quick actions" data-tour="quick-actions" className="mb-5">
      <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-9">
        {QUICK_ACTIONS.map(({ label, hint, to, hash, icon: Icon }) => (
          <li key={label}>
            <Link
              to={to}
              hash={hash}
              className="tap group flex h-full items-center gap-2.5 rounded-lg border border-line bg-surface px-2.5 py-2 sm:gap-3 sm:px-3 sm:py-2.5 shadow-[var(--shadow-card)] transition-colors hover:border-line-strong hover:bg-sunken 2xl:flex-col 2xl:items-start 2xl:gap-2"
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-route-soft text-route sm:size-8">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold leading-snug text-ink sm:text-[14px]">{label}</span>
                <span className="block text-[12.5px] leading-snug text-ink-3 max-sm:hidden">{hint}</span>
              </span>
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
}: {
  label: string;
  value: string | number;
  sub: string;
  tone?: Tone;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)]">
      <p className="truncate text-[13px] font-medium text-ink-3">{label}</p>
      <p
        className={cn(
          "num mt-1 text-[clamp(1.5rem,2.2vw,1.85rem)] font-semibold leading-none tracking-[-0.02em]",
          TONE_TEXT[tone],
        )}
      >
        {value}
      </p>
      <p className="mt-1.5 truncate text-[12.5px] text-ink-3">{sub}</p>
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
    <section aria-label="Key numbers" data-tour="kpis" className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      <Kpi label="Blankets available" value={free.BLANKET} sub="Checked stock at all centres" />
      <Kpi label="Jackets available" value={free.JACKET} sub="Checked stock at all centres" />
      <Kpi
        label="Approved shelter demand"
        value={ready ? approved : dash}
        sub={ready ? `${pending} more awaiting review` : "Calculating"}
      />
      <Kpi
        label="Additional shortage"
        value={ready ? shortage : dash}
        sub="Not covered by free stock, incl. pending"
        tone={!ready ? "neutral" : shortage > 0 ? "short" : "ok"}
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
        label="Critical shelters"
        value={`${critical} of ${shelters.length}`}
        sub="Need stock before tonight"
        tone={critical ? "short" : "ok"}
      />
      <Kpi
        label="Active collection centres"
        value={centres.length}
        sub={lowStockCentres ? `${lowStockCentres} low on stock` : "All stocked"}
        tone={lowStockCentres ? "hold" : "neutral"}
      />
      <Kpi label="Active shelters" value={shelters.length} sub={`${people} people tonight`} />
      <Kpi label="Completed deliveries" value={completed} sub="Handed over this session" />
      <Kpi label="Pending volunteer approvals" value={dash} sub="Available once accounts are connected" />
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
  const live = tonight?.source === "open-meteo";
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
    { key: "held", label: "Held for pickup", color: S2 },
    { key: "collected", label: "On vans", color: S3 },
    { key: "delivered", label: "Delivered", color: S4 },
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

function PipelineChart() {
  const reservations = useVillageStore((s) => s.reservations);
  const deliveries = useVillageStore((s) => s.deliveries);
  const rows = useMemo(() => deliveryPipeline(reservations, deliveries), [reservations, deliveries]);
  const total = rows.reduce((n, r) => n + r.count, 0);
  const series: Series[] = [{ key: "count", label: "Deliveries", color: S1 }];
  return (
    <ChartFrame
      title="Delivery status"
      unit="Number of deliveries by stage, this session"
      state={total === 0 ? "empty" : "ready"}
      emptyText="No deliveries yet. Reserve stock for a run to start one."
      height={150}
      table={{
        caption: "Deliveries by stage",
        columns: ["Stage", "Deliveries"],
        rows: rows.map((r) => [r.label, r.count]),
      }}
    >
      <BarChart
        unit="deliveries"
        series={series}
        rows={rows.map((r) => ({ key: r.key, label: r.label, values: [r.count] }))}
      />
    </ChartFrame>
  );
}

function DistrictChart() {
  const shelters = useVillageStore((s) => s.shelters);
  const needs = useVillageStore((s) => s.needs);
  const state = useChartState();
  const rows = useMemo(() => demandByDistrict(shelters, needs), [shelters, needs]);
  const series: Series[] = [
    { key: "blankets", label: "Blankets", color: S1 },
    { key: "jackets", label: "Jackets", color: S2 },
  ];
  return (
    <ChartFrame
      title="Shelter demand by location"
      unit="Tonight's requirement, items per district"
      legend={<Legend series={series} />}
      state={state === "ready" && rows.length === 0 ? "empty" : state}
      height={150}
      table={{
        caption: "Tonight's requirement by district",
        columns: ["District", "People", "Blankets", "Jackets"],
        rows: rows.map((r) => [r.district, r.people, r.blankets, r.jackets]),
      }}
    >
      <BarChart
        unit="items"
        series={series}
        rows={rows.map((r) => ({ key: r.district, label: r.district, values: [r.blankets, r.jackets] }))}
      />
    </ChartFrame>
  );
}

type DaysFilter = "7" | "14";

function MovementChart() {
  const [days, setDays] = useState<DaysFilter>("14");
  const intake = useVillageStore((s) => s.intake);
  const reservations = useVillageStore((s) => s.reservations);
  const m = useMemo(() => inventoryMovement(intake, reservations, Number(days)), [intake, reservations, days]);
  const series = [
    { key: "in", label: "Received (passed checks)", color: S1, values: m.received },
    { key: "out", label: "Delivered to shelters", color: S4, values: m.delivered },
  ];
  return (
    <ChartFrame
      title="Inventory movement over time"
      unit={`Items per completed day. So far this session: ${m.today.received} received, ${m.today.delivered} delivered.`}
      sample="Sample history"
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
          detail: `${Math.abs(bal)} short across centres against approved and pending demand.`,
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
      detail: "Shelters accept, edit or reject tonight's suggestion.",
      to: "/shelters",
      hash: "pending",
      tag: "Review",
    });
  const waiting = intake.filter((b) => b.status === "PENDING").length;
  if (waiting)
    items.push({
      tone: "hold",
      text: `${waiting} donation batch${waiting > 1 ? "es" : ""} awaiting intake`,
      detail: "Checked items become available to claim.",
      to: "/inventory",
      hash: "intake",
      tag: "Intake",
    });
  const moving = reservations.filter((r) => r.status === "COLLECTED").length;
  if (moving)
    items.push({
      tone: "route",
      text: `${moving} load${moving > 1 ? "s" : ""} on the way`,
      detail: "Awaiting PIN handover at the shelter.",
      to: "/volunteer",
      hash: "runs",
      tag: "Delivery",
    });

  return (
    <Panel
      id="priorities"
      title="Needs attention"
      meta={<span>Sorted by urgency</span>}
      className="shadow-[var(--shadow-card)]"
    >
      <div data-tour="priorities">
        {items.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-ok">Nothing needs attention right now.</p>
        ) : (
          <ul className="-my-1 divide-y divide-line">
            {items.slice(0, 7).map((i) => (
              <li key={i.text}>
                <Link to={i.to} hash={i.hash} className="tap group flex items-start gap-3 py-2.5 hover:bg-sunken/60">
                  <StatusText
                    tone={i.tone}
                    className="mono mt-0.5 w-[4.6rem] shrink-0 text-[11.5px] uppercase tracking-[0.06em]"
                  >
                    {i.tag}
                  </StatusText>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-ink">{i.text}</span>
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
  return (
    <div>
      <StatusBar />
      <TopException />
      <QuickActions />
      <Kpis />
      <div className="mb-5">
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
        <div className="min-w-0 lg:col-span-6">
          <StockStageChart />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <PipelineChart />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <DistrictChart />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <MovementChart />
        </div>
        <div className="min-w-0 lg:col-span-8">
          <DemandSupplyPanel />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Panel
            id="recent"
            title="Recent activity"
            className="shadow-[var(--shadow-card)]"
            meta={
              <Link to="/activity" className="font-semibold text-route hover:underline">
                All activity
              </Link>
            }
          >
            <ActivityList limit={6} />
          </Panel>
        </div>
      </div>
      <p className="mt-6 flex items-center gap-2 text-[13px] text-ink-3">
        <HandHeart className="size-4" aria-hidden />
        Sample data and a scripted sample forecast, calculated by the same demand engine the planned backend will use.
        Nothing here is live.
      </p>
    </div>
  );
}
