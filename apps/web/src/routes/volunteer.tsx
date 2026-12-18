import { createFileRoute } from "@tanstack/react-router";

import { ITEM_LABEL, VOLUNTEER_STATUS_LABEL, urgencyTone } from "@/components/hud/hud-utils";
import { DataSourceNotice, PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

export const Route = createFileRoute("/volunteer")({
  head: () => ({ meta: [{ title: "Volunteers | Blanket Run" }] }),
  component: VolunteerPage,
});

function VolunteerPage() {
  const volunteers = useVillageStore((s) => s.volunteers);
  const shelters = useVillageStore((s) => s.shelters);
  const centres = useVillageStore((s) => s.centres);
  const deliveries = useVillageStore((s) => s.deliveries);

  const openNeeds = shelters
    .flatMap((s) =>
      s.demands
        .filter((d) => d.requestedQty > d.fulfilledQty)
        .map((d) => ({ shelter: s, demand: d, remaining: d.requestedQty - d.fulfilledQty })),
    )
    .toSorted((a, b) => {
      const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as const;
      return rank[a.demand.urgency] - rank[b.demand.urgency] || b.remaining - a.remaining;
    });

  return (
    <div>
      <PageHeader
        eyebrow="Volunteers"
        title="Dispatch and pickup claims"
        description="Who is on shift, what they are carrying, and which shelter needs are still open. Sign-in and claiming pickups arrive with the backend phase."
      />
      <DataSourceNotice>Claiming a pickup is not available until the reservation API is connected.</DataSourceNotice>

      <h2 className="mb-3 text-sm font-semibold text-slate-200">On shift</h2>
      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {volunteers.map((vol) => {
          const centre = centres.find((c) => c.id === vol.assignedCentreId);
          const run = deliveries.find((d) => d.volunteerId === vol.id);
          return (
            <Card key={vol.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className="size-2.5 shrink-0 rounded-full ring-1 ring-white/20"
                    style={{ backgroundColor: vol.coatColor }}
                    aria-hidden
                  />
                  <CardTitle>{vol.name}</CardTitle>
                </div>
                <CardDescription>{vol.role}</CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Status</dt>
                    <dd className="text-slate-200">{VOLUNTEER_STATUS_LABEL[vol.status]}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Assigned to</dt>
                    <dd className="truncate text-slate-200">{centre?.name ?? "Standby"}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Current run</dt>
                    <dd className="text-slate-200">
                      {run ? `${run.vehicleLabel} · ${run.quantity} ${ITEM_LABEL[run.itemType]}` : "None"}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Open shelter needs</CardTitle>
          <CardDescription>Ordered by urgency, then by shortfall.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-white/[0.06]">
            {openNeeds.map(({ shelter, demand, remaining }) => {
              const tone = urgencyTone(demand.urgency);
              return (
                <li
                  key={demand.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-xs first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-white">{demand.label}</p>
                    <p className="text-slate-400">
                      {shelter.name} · {shelter.district}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="num  text-slate-200">{remaining} needed</span>
                    <span className={cn("flex w-16 items-center gap-1.5", tone.text)}>
                      <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden />
                      {tone.label}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
