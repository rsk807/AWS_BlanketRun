import { createFileRoute } from "@tanstack/react-router";

import { ITEM_LABEL, PHASE_META, pct, urgencyTone } from "@/components/hud/hud-utils";
import { DataSourceNotice, PageHeader, StatTile } from "@/components/layout/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

export const Route = createFileRoute("/operations")({
  head: () => ({ meta: [{ title: "Operations | Blanket Run" }] }),
  component: OperationsPage,
});

function OperationsPage() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const events = useVillageStore((s) => s.events);
  const simStatus = useVillageStore((s) => s.simStatus);

  const nameOfCentre = (id: string) => centres.find((c) => c.id === id)?.name ?? id;
  const nameOfShelter = (id: string) => shelters.find((s) => s.id === id)?.name ?? id;

  const blanketsAvailable = centres
    .flatMap((c) => c.inventory)
    .filter((i) => i.itemType === "THERMAL_BLANKET")
    .reduce((sum, i) => sum + i.availableQty, 0);
  const reserved = centres.flatMap((c) => c.inventory).reduce((sum, i) => sum + i.reservedQty, 0);
  const shortfall = shelters
    .flatMap((s) => s.demands)
    .reduce((sum, d) => sum + Math.max(0, d.requestedQty - d.fulfilledQty), 0);
  const critical = shelters.filter((s) => s.urgency === "CRITICAL").length;

  return (
    <div>
      <PageHeader
        eyebrow="Operations"
        title="Inventory and shelter demand"
        description="Stock at each collection centre, open needs at each shelter, and vans currently on the road. The same records drive the village map."
      />
      <DataSourceNotice />

      <section
        aria-label="Summary"
        className="surface-panel mb-6 grid grid-cols-2 divide-white/[0.06] rounded-lg max-md:[&>*:nth-child(n+3)]:border-t md:grid-cols-4 md:divide-x"
      >
        <StatTile label="Blankets in stock" value={blanketsAvailable} hint="Across all centres" />
        <StatTile label="Units reserved" value={reserved} hint="Held for pickups" />
        <StatTile label="Units still needed" value={shortfall} tone="amber" hint="Open shelter requests" />
        <StatTile
          label="Critical shelters"
          value={critical}
          tone={critical > 0 ? "critical" : "default"}
          hint={`of ${shelters.length} shelters`}
        />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Collection centres</CardTitle>
            <CardDescription>Available and reserved stock</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.06]">
            {centres.map((centre) => (
              <div key={centre.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-white">{centre.name}</p>
                    <p className="text-xs text-slate-400">{centre.district}</p>
                  </div>
                  <span className="text-xs text-slate-400">{centre.status === "LOW_STOCK" ? "Low stock" : "Open"}</span>
                </div>
                <table className="w-full text-xs">
                  <thead className="sr-only">
                    <tr>
                      <th>Item</th>
                      <th>Available</th>
                      <th>Reserved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {centre.inventory.map((item) => (
                      <tr key={item.itemType}>
                        <td className="py-1 text-slate-300">{item.label}</td>
                        <td className="py-1 text-right num  text-white">
                          {item.availableQty}
                          <span className="text-slate-400"> avail</span>
                        </td>
                        <td className="w-24 py-1 text-right num  text-slate-400">{item.reservedQty} res</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Shelters</CardTitle>
            <CardDescription>Occupancy and open winter supply needs</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.06]">
            {shelters.map((shelter) => {
              const tone = urgencyTone(shelter.urgency);
              return (
                <div key={shelter.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-white">{shelter.name}</p>
                      <p className="text-xs tabular-nums text-slate-400">
                        {shelter.district} · {shelter.occupancy}/{shelter.capacity} beds
                      </p>
                    </div>
                    <span className={cn("flex items-center gap-1.5 text-xs", tone.text)}>
                      <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden />
                      {tone.label}
                    </span>
                  </div>
                  {shelter.demands.map((demand) => (
                    <div key={demand.id} className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-slate-300">{demand.label}</span>
                        <span className="num  text-slate-400">
                          {demand.fulfilledQty}/{demand.requestedQty} received
                        </span>
                      </div>
                      <div className="h-1 overflow-hidden rounded-full bg-white/[0.07]">
                        <div
                          className={cn("h-full rounded-full", tone.bar)}
                          style={{ width: `${pct(demand.fulfilledQty, demand.requestedQty)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Delivery runs</CardTitle>
            <CardDescription>Demonstration scenario. It advances only while the village map is open.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.06]">
            {deliveries.map((del) => {
              const phase = PHASE_META[simStatus[del.id]?.phase ?? "waiting"];
              return (
                <div key={del.id} className="flex items-start justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      {del.vehicleLabel} <span className="font-medium text-slate-400">· {del.volunteerName}</span>
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      {nameOfCentre(del.centreId)} → {nameOfShelter(del.shelterId)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={cn("inline-flex items-center gap-1.5 font-semibold", phase.tone)}>
                      <span className={cn("size-1.5 rounded-full", phase.dot)} aria-hidden />
                      {phase.label}
                    </span>
                    <p className="num mt-1 text-slate-400">
                      {del.quantity} {ITEM_LABEL[del.itemType]}
                    </p>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Activity log</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="divide-y divide-white/[0.06]">
              {events.map((evt) => (
                <li key={evt.id} className="flex items-baseline gap-3 py-2.5 text-xs first:pt-0 last:pb-0">
                  <time className="shrink-0 num text-[11px]  text-slate-400">{evt.timestamp}</time>
                  <span className="text-slate-200">{evt.message}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
