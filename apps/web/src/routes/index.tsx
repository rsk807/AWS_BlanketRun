import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, Map as MapIcon, Mountain } from "lucide-react";

import {
  Metric,
  MetricStrip,
  Panel,
  SourceNotice,
  UrgencyBadge,
  ViewHeader,
} from "@/components/dashboard/dashboard-ui";
import { ActivityList } from "@/components/hud/ActivityFeed";
import { ColdWaveAlert, DemandSupplyPanel, fmtTemp } from "@/components/ops/ops-ui";
import { totalAvailable, useSupplyGap, useTonight } from "@/lib/ops-selectors";
import { byUrgency, shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

export const Route = createFileRoute("/")({
  head: () => pageHead("/", "Overview"),
  component: OverviewPage,
});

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
      <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-line bg-ok-soft px-4 py-3 text-[13px] text-ok">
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
          <p className="text-[14px] font-bold text-ink">{title}</p>
          <p className="text-[12.5px] text-ink-2">{detail}</p>
        </div>
      </div>
      <Link
        to={to}
        className="tap inline-flex items-center gap-1 text-[12.5px] font-semibold text-short hover:underline"
      >
        Act on it <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}

function Kpis() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const reservations = useVillageStore((s) => s.reservations);
  const status = useVillageStore((s) => s.opsStatus);
  const tonight = useTonight();
  const gap = useSupplyGap();

  const free = totalAvailable(centres);
  const held = centres.flatMap((c) => c.inventory).reduce((n, i) => n + i.reservedQty, 0);
  const holds = reservations.filter((r) => r.status === "HELD").length;
  const active =
    deliveries.filter((d) => d.status !== "DELIVERED").length +
    reservations.filter((r) => r.status === "COLLECTED" && !r.id.startsWith("res-del-")).length;
  const attention = shelters.filter((s) => {
    const u = shelterUrgency(s);
    return u === "CRITICAL" || u === "HIGH";
  }).length;
  const balance = gap ? Math.min(gap.BLANKET.balanceIncludingPending, gap.JACKET.balanceIncludingPending) : null;

  return (
    <MetricStrip>
      <Metric
        label="Tonight's low"
        value={tonight ? fmtTemp(tonight.minC) : "—"}
        sub={
          tonight
            ? tonight.source === "sample"
              ? "Sample forecast"
              : "Open-Meteo"
            : status === "ready"
              ? "No forecast"
              : "Loading"
        }
        tone="route"
      />
      <Metric label="Free stock" value={`${free.BLANKET} / ${free.JACKET}`} sub="Blankets / jackets at centres" />
      <Metric
        label="Reserved (held)"
        value={held}
        sub={`${holds} hold${holds === 1 ? "" : "s"} awaiting pickup`}
        tone={held ? "hold" : "neutral"}
      />
      <Metric label="Active deliveries" value={active} sub="Loading or on the road" />
      <Metric
        label="Shelters needing attention"
        value={`${attention} of ${shelters.length}`}
        sub="High or critical"
        tone={attention ? "short" : "ok"}
      />
      <Metric
        label="Tonight's balance"
        value={balance === null ? "—" : balance < 0 ? `${Math.abs(balance)} short` : "Covered"}
        sub="Worst item, incl. pending review"
        tone={balance === null ? "neutral" : balance < 0 ? "short" : "ok"}
      />
    </MetricStrip>
  );
}

function SheltersAttention() {
  const shelters = useVillageStore((s) => s.shelters);
  return (
    <Panel
      id="attention"
      title="Shelters"
      meta={
        <Link to="/shelters" className="font-semibold text-route hover:underline">
          Review demand
        </Link>
      }
    >
      <ul className="divide-y divide-line">
        {[...shelters].toSorted(byUrgency).map((s) => (
          <li key={s.id} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[13px] font-semibold text-ink">{s.name}</span>
              <UrgencyBadge urgency={shelterUrgency(s)} />
            </div>
            <p className="mt-0.5 text-[12px] text-ink-3">{urgencyReason(s)}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function WorkspaceLinks() {
  const links = [
    {
      to: "/map" as const,
      icon: MapIcon,
      title: "Geographic map",
      body: "Centres, shelters and routes on OpenStreetMap.",
    },
    {
      to: "/village" as const,
      icon: Mountain,
      title: "3D village",
      body: "The same operation as a navigable winter village.",
    },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {links.map(({ to, icon: Icon, title, body }) => (
        <Link
          key={to}
          to={to}
          className="group flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 transition-colors hover:border-line-strong hover:bg-sunken"
        >
          <Icon className="size-5 shrink-0 text-route" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-bold text-ink">{title}</span>
            <span className="block text-[12px] text-ink-3">{body}</span>
          </span>
          <ArrowRight className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ))}
    </div>
  );
}

function OverviewPage() {
  return (
    <div>
      <ViewHeader
        title="Tonight's operations"
        purpose="Donated stock, shelter demand from the overnight forecast, and deliveries in progress."
      />
      <SourceNotice>
        Sample data and a scripted sample forecast. Calculations use the same demand engine as the planned AWS backend;
        no AWS service is connected to this build.
      </SourceNotice>
      <TopException />
      <Kpis />
      <div className={cn("mb-5")}>
        <ColdWaveAlert />
      </div>
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          <DemandSupplyPanel />
          <WorkspaceLinks />
        </div>
        <div className="min-w-0 space-y-5 lg:col-span-4">
          <SheltersAttention />
          <Panel
            id="recent"
            title="Recent activity"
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
    </div>
  );
}
