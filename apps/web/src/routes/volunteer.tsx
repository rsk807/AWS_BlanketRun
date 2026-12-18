import { createFileRoute } from "@tanstack/react-router";

import {
  Avatar,
  Bar,
  Metric,
  MetricStrip,
  Panel,
  PhaseBadge,
  ShowInVillage,
  UrgencyBadge,
  ViewHeader,
} from "@/components/dashboard/dashboard-ui";
import { ITEM_LABEL } from "@/components/hud/hud-utils";
import { SHELTER_STAFF } from "@/data/initial-village";
import { byUrgency, shelterUrgency, shortfall } from "@/lib/shelter-status";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { Volunteer } from "@/types/domain";

export const Route = createFileRoute("/volunteer")({
  head: () => ({ meta: [{ title: "Volunteers | Blanket Run" }] }),
  component: VolunteerPage,
});

function VolunteerCard({ volunteer }: { volunteer: Volunteer }) {
  const deliveries = useVillageStore((s) => s.deliveries);
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const activity = useVillageStore((s) => s.peopleStatus[volunteer.id]);
  const simStatus = useVillageStore((s) => s.simStatus);

  const runs = deliveries.filter((d) => d.volunteerId === volunteer.id);
  const current = runs.find((d) => d.status !== "DELIVERED") ?? runs[0];
  const completed = runs.filter((d) => d.status === "DELIVERED");
  const units = completed.reduce((n, d) => n + d.quantity, 0);
  const stationed = shelters.find((s) => s.id === volunteer.stationedAtShelterId);
  const centre = centres.find((c) => c.id === (current?.centreId ?? volunteer.assignedCentreId));
  const status = current ? simStatus[current.id] : undefined;
  const progress = Math.round((status?.progress ?? 0) * 100);

  return (
    <article className="glass flex flex-col rounded-xl p-4">
      <div className="flex items-start gap-3">
        <Avatar name={volunteer.name} color={volunteer.coatColor} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate text-[15px] font-bold text-white">{volunteer.name}</h3>
            <ShowInVillage
              entity={{ kind: "volunteer", id: volunteer.id }}
              label={`Show ${volunteer.name} in the village`}
            />
          </div>
          <p className="text-xs text-slate-400">{volunteer.role}</p>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 font-semibold",
            volunteer.onShift ? "text-emerald-300" : "text-slate-400",
          )}
        >
          <span className={cn("size-1.5 rounded-full", volunteer.onShift ? "bg-emerald-400" : "bg-slate-500")} />
          {volunteer.onShift ? "On shift" : "Off shift"}
        </span>
        <span className="text-slate-500">·</span>
        <span className="truncate text-slate-200">{activity?.label ?? "Starting shift"}</span>
      </div>

      <div className="mt-3 flex-1 rounded-lg bg-white/[0.035] px-3 py-2.5 text-xs">
        {current ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white">{current.vehicleLabel}</span>
              <PhaseBadge phase={status?.phase ?? "waiting"} />
            </div>
            <dl className="mt-1.5 space-y-0.5 text-slate-400">
              <div className="flex justify-between gap-2">
                <dt>Pickup</dt>
                <dd className="truncate text-right text-slate-200">{centre?.name}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Drop-off</dt>
                <dd className="truncate text-right text-slate-200">
                  {shelters.find((s) => s.id === current.shelterId)?.name}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Cargo</dt>
                <dd className="num text-right text-slate-200">
                  {current.quantity} {ITEM_LABEL[current.itemType]}
                </dd>
              </div>
            </dl>
            <div className="mt-2 flex items-center gap-2">
              <Bar value={progress} tone="bg-amber-400" />
              <span className="num w-8 text-right text-slate-400">{progress}%</span>
            </div>
          </>
        ) : stationed ? (
          <>
            <p className="font-semibold text-white">Stationed at {stationed.name}</p>
            <p className="mt-0.5 text-slate-400">Receives deliveries and coordinates on site.</p>
          </>
        ) : (
          <p className="text-slate-400">No assignment yet.</p>
        )}
      </div>

      <p className="mt-2.5 text-[11px] text-slate-400">
        Workload this session:{" "}
        <span className="num text-slate-200">
          {completed.length} {completed.length === 1 ? "run" : "runs"} completed
          {units > 0 ? `, ${units} units delivered` : ""}
        </span>
      </p>
    </article>
  );
}

function VolunteerPage() {
  const volunteers = useVillageStore((s) => s.volunteers);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const simStatus = useVillageStore((s) => s.simStatus);
  const peopleStatus = useVillageStore((s) => s.peopleStatus);

  const onShift = volunteers.filter((v) => v.onShift);
  const offShift = volunteers.filter((v) => !v.onShift);
  const driving = volunteers.filter((v) => peopleStatus[v.id]?.state === "driving").length;
  const completedRuns = deliveries.filter((d) => d.status === "DELIVERED").length;

  return (
    <div>
      <ViewHeader
        view="Volunteers"
        title="Field coordination"
        purpose="Who is out, what each person is carrying, and which shelters are expecting them."
      />

      <MetricStrip>
        <Metric label="On shift" value={onShift.length} sub={`of ${volunteers.length} volunteers`} />
        <Metric label="Driving now" value={driving} sub="In a delivery van" tone="ice" />
        <Metric label="Runs completed" value={`${completedRuns}/${deliveries.length}`} sub="This session" />
      </MetricStrip>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <h2 className="mb-2.5 text-[13px] font-bold text-white">On shift</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {onShift.map((v) => (
              <VolunteerCard key={v.id} volunteer={v} />
            ))}
          </div>
          <h2 className="mb-2 mt-5 text-[13px] font-bold text-white">Off shift</h2>
          {offShift.length === 0 ? (
            <p className="text-xs text-slate-400">Everyone in the roster is on shift.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {offShift.map((v) => (
                <VolunteerCard key={v.id} volunteer={v} />
              ))}
            </div>
          )}
        </div>

        <Panel title="Shelter coordination" meta="on site and inbound" className="lg:col-span-4 lg:self-start">
          <div className="space-y-4">
            {[...shelters].toSorted(byUrgency).map((s) => {
              const liaison = volunteers.find((v) => v.stationedAtShelterId === s.id);
              const staff = SHELTER_STAFF.some((m) => m.shelterId === s.id);
              const inbound = deliveries.filter((d) => d.shelterId === s.id);
              const open = s.demands.filter((d) => shortfall(d) > 0);
              return (
                <div key={s.id} className="border-b border-white/[0.06] pb-3.5 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] font-semibold text-white">{s.name}</p>
                    <UrgencyBadge urgency={shelterUrgency(s)} />
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-slate-400">
                    On site:{" "}
                    <span className="text-slate-200">
                      {liaison
                        ? `${liaison.name} (${liaison.role.toLowerCase()})`
                        : staff
                          ? "Shelter staff"
                          : "Nobody assigned"}
                    </span>
                  </p>
                  {inbound.map((d) => (
                    <div key={d.id} className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">
                        {d.vehicleLabel} · <span className="text-slate-400">{d.volunteerName}</span>
                      </span>
                      <PhaseBadge phase={simStatus[d.id]?.phase ?? "waiting"} />
                    </div>
                  ))}
                  <p className="mt-1.5 text-[11.5px] text-slate-400">
                    {open.length === 0
                      ? "All requested supplies received."
                      : `Still needs ${open.map((d) => `${shortfall(d)} ${d.label.toLowerCase()}`).join(", ")}.`}
                  </p>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
    </div>
  );
}
