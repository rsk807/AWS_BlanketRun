import { createFileRoute } from "@tanstack/react-router";

import {
  Bar,
  Metric,
  MetricStrip,
  Panel,
  PhaseBadge,
  ShowInVillage,
  UrgencyBadge,
  ViewHeader,
} from "@/components/dashboard/dashboard-ui";
import { EVENT_TONE, ITEM_LABEL, pct, urgencyTone } from "@/components/hud/hud-utils";
import { EventTime } from "@/components/ui/local-time";
import { byUrgency, shelterUrgency, shortfall, shortfallRatio, urgencyReason } from "@/lib/shelter-status";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

export const Route = createFileRoute("/operations")({
  head: () => ({ meta: [{ title: "Operations | Blanket Run" }] }),
  component: OperationsPage,
});

interface Alert {
  id: string;
  level: "critical" | "warning";
  title: string;
  detail: string;
  entity: { kind: "shelter" | "centre"; id: string };
}

function OperationsPage() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const volunteers = useVillageStore((s) => s.volunteers);
  const events = useVillageStore((s) => s.events);
  const simStatus = useVillageStore((s) => s.simStatus);

  const nameOf = (id: string) =>
    centres.find((c) => c.id === id)?.name ?? shelters.find((s) => s.id === id)?.name ?? id;
  const coatOf = (id: string) => volunteers.find((v) => v.id === id)?.coatColor ?? "#64748b";

  const inventory = centres.flatMap((c) => c.inventory);
  const blankets = inventory.filter((i) => i.itemType === "THERMAL_BLANKET").reduce((n, i) => n + i.availableQty, 0);
  const reserved = inventory.reduce((n, i) => n + i.reservedQty, 0);
  const openShortfall = shelters.flatMap((s) => s.demands).reduce((n, d) => n + shortfall(d), 0);
  const active = deliveries.filter((d) => {
    const phase = simStatus[d.id]?.phase;
    return phase === "outbound" || phase === "unloading" || phase === "returning";
  }).length;
  const critical = shelters.filter((s) => shelterUrgency(s) === "CRITICAL").length;

  // Alerts come only from current data, so they clear when the condition does.
  const alerts: Alert[] = [
    ...shelters
      .filter((s) => shelterUrgency(s) === "CRITICAL")
      .map((s) => ({
        id: `crit-${s.id}`,
        level: "critical" as const,
        title: `${s.name} is critical`,
        detail: urgencyReason(s),
        entity: { kind: "shelter" as const, id: s.id },
      })),
    ...shelters.flatMap((s) =>
      shelterUrgency(s) === "CRITICAL"
        ? []
        : s.demands
            .filter((d) => shortfallRatio(d) >= 0.4)
            .map((d) => ({
              id: `short-${d.id}`,
              level: "warning" as const,
              title: `${s.name}: ${d.label.toLowerCase()}`,
              detail: `${shortfall(d)} of ${d.requestedQty} still needed`,
              entity: { kind: "shelter" as const, id: s.id },
            })),
    ),
    ...centres.flatMap((c) =>
      c.inventory
        .filter((i) => i.availableQty < 10)
        .map((i) => ({
          id: `low-${c.id}-${i.itemType}`,
          level: "warning" as const,
          title: `${c.name}: low ${i.label.toLowerCase()}`,
          detail: `${i.availableQty} available`,
          entity: { kind: "centre" as const, id: c.id },
        })),
    ),
  ];

  return (
    <div>
      <ViewHeader
        view="Operations"
        title="Logistics control"
        purpose="Stock, shelter needs and every van on the road, from the same live state as the village."
      />

      <MetricStrip>
        <Metric label="Blankets in stock" value={blankets} sub="Available to dispatch" />
        <Metric label="Units reserved" value={reserved} sub="Held for vans" />
        <Metric label="Still needed" value={openShortfall} sub="Across all shelters" tone="amber" />
        <Metric label="Vans on the road" value={`${active}/${deliveries.length}`} sub="Simulated runs" tone="ice" />
        <Metric
          label="Critical shelters"
          value={critical}
          sub={`of ${shelters.length} shelters`}
          tone={critical > 0 ? "critical" : undefined}
        />
      </MetricStrip>

      <div className="grid gap-4 lg:grid-cols-12">
        <Panel title="Dispatch board" meta="Demonstration scenario" className="lg:col-span-8" bodyClassName="px-0 py-0">
          {/* Phones: one readable card per van instead of a wide table */}
          <ul className="divide-y divide-white/[0.05] sm:hidden">
            {deliveries.map((d) => {
              const status = simStatus[d.id];
              const progress = Math.round((status?.progress ?? 0) * 100);
              return (
                <li key={d.id} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-white">{d.vehicleLabel}</p>
                    <PhaseBadge phase={status?.phase ?? "waiting"} />
                  </div>
                  <p className="mt-0.5 text-slate-400">
                    {d.volunteerName} · {d.quantity} {ITEM_LABEL[d.itemType]}
                  </p>
                  <p className="mt-0.5 text-slate-300">
                    {nameOf(d.centreId)} → {nameOf(d.shelterId)}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Bar value={progress} tone="bg-amber-400" />
                    <span className="num w-8 text-right text-slate-400">{progress}%</span>
                    <ShowInVillage
                      entity={{ kind: "delivery", id: d.id }}
                      label={`Follow ${d.vehicleLabel} in the village`}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="text-[10.5px] uppercase tracking-[0.07em] text-slate-400">
                <tr className="border-b border-white/[0.06]">
                  <th className="px-4 py-2 font-semibold">Van</th>
                  <th className="px-2 py-2 font-semibold">Route</th>
                  <th className="px-2 py-2 font-semibold">Cargo</th>
                  <th className="px-2 py-2 font-semibold">Status</th>
                  <th className="w-[18%] px-2 py-2 font-semibold">Progress</th>
                  <th className="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {deliveries.map((d) => {
                  const status = simStatus[d.id];
                  const progress = Math.round((status?.progress ?? 0) * 100);
                  return (
                    <tr key={d.id} className="transition-colors hover:bg-white/[0.025]">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-white">{d.vehicleLabel}</p>
                        <p className="flex items-center gap-1.5 text-slate-400">
                          <span className="size-1.5 rounded-full" style={{ background: coatOf(d.volunteerId) }} />
                          {d.volunteerName}
                        </p>
                      </td>
                      <td className="px-2 py-2.5 text-slate-300">
                        {nameOf(d.centreId)}
                        <span className="text-slate-500"> → </span>
                        {nameOf(d.shelterId)}
                      </td>
                      <td className="num px-2 py-2.5 text-slate-300">
                        {d.quantity} {ITEM_LABEL[d.itemType]}
                      </td>
                      <td className="px-2 py-2.5">
                        <PhaseBadge phase={status?.phase ?? "waiting"} />
                      </td>
                      <td className="px-2 py-2.5">
                        <div className="flex items-center gap-2">
                          <Bar value={progress} tone="bg-amber-400" />
                          <span className="num w-8 text-right text-slate-400">{progress}%</span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5">
                        <ShowInVillage
                          entity={{ kind: "delivery", id: d.id }}
                          label={`Follow ${d.vehicleLabel} in the village`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Alerts" meta={alerts.length ? `${alerts.length} open` : "All clear"} className="lg:col-span-4">
          {alerts.length === 0 ? (
            <p className="py-2 text-xs text-slate-400">No shortages or stock warnings right now.</p>
          ) : (
            <ul className="space-y-2">
              {alerts.map((a) => (
                <li
                  key={a.id}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg px-3 py-2",
                    a.level === "critical" ? "bg-red-500/[0.09]" : "bg-amber-400/[0.06]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      a.level === "critical" ? "bg-red-400" : "bg-amber-400",
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-xs font-semibold",
                        a.level === "critical" ? "text-red-200" : "text-amber-200",
                      )}
                    >
                      {a.title}
                    </p>
                    <p className="text-[11.5px] text-slate-400">{a.detail}</p>
                  </div>
                  <ShowInVillage entity={a.entity} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Collection centre inventory" meta="available · reserved" className="lg:col-span-6">
          <div className="space-y-4">
            {centres.map((c) => (
              <div key={c.id}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-semibold text-white">{c.name}</p>
                    <p className="text-[11px] text-slate-400">{c.district}</p>
                  </div>
                  <ShowInVillage entity={{ kind: "centre", id: c.id }} />
                </div>
                <table className="w-full text-xs">
                  <tbody>
                    {c.inventory.map((item) => {
                      const total = item.availableQty + item.reservedQty;
                      return (
                        <tr key={item.itemType}>
                          <td className="w-[42%] py-1 pr-2 text-slate-300">{item.label}</td>
                          <td className="py-1 pr-3">
                            <div className="flex h-1 overflow-hidden rounded-full bg-white/[0.07]">
                              <div className="bg-sky-400" style={{ width: `${pct(item.availableQty, total)}%` }} />
                              <div className="bg-amber-400/80" style={{ width: `${pct(item.reservedQty, total)}%` }} />
                            </div>
                          </td>
                          <td className="num w-10 py-1 text-right font-semibold text-white">{item.availableQty}</td>
                          <td className="num w-10 py-1 text-right text-slate-400">{item.reservedQty}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Shelter requirements" meta="most urgent first" className="lg:col-span-6">
          <div className="space-y-4">
            {[...shelters].toSorted(byUrgency).map((s) => {
              const urgency = shelterUrgency(s);
              const tone = urgencyTone(urgency);
              return (
                <div key={s.id}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-white">{s.name}</p>
                      <p className="num text-[11px] text-slate-400">
                        {s.occupancy}/{s.capacity} beds · {s.district}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <UrgencyBadge urgency={urgency} />
                      <ShowInVillage entity={{ kind: "shelter", id: s.id }} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {s.demands.map((d) => (
                      <div key={d.id} className="grid grid-cols-[42%_1fr_auto] items-center gap-3 text-xs">
                        <span className="truncate text-slate-300">{d.label}</span>
                        <Bar value={pct(d.fulfilledQty, d.requestedQty)} tone={tone.bar} />
                        <span className="num whitespace-nowrap text-slate-400">
                          {d.fulfilledQty}/{d.requestedQty}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="Activity timeline" meta="Your local time" className="lg:col-span-12">
          <ol className="relative space-y-2.5 border-l border-white/[0.08] pl-4">
            {events.slice(0, 10).map((e) => {
              const tone = EVENT_TONE[e.type];
              return (
                <li key={e.id} className="relative text-xs">
                  <span
                    className={cn("absolute -left-[19px] top-1 size-2 rounded-full ring-2 ring-[#0b1322]", tone.dot)}
                  />
                  <div className="flex items-baseline gap-2">
                    <EventTime event={e} className="num w-16 shrink-0 text-[11px] text-slate-400" />
                    <p className="text-slate-200">
                      <span className="sr-only">{tone.label}: </span>
                      {e.message}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
