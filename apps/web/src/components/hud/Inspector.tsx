import { ChevronDown, ChevronUp, Crosshair, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import React from "react";

import { DATA_SOURCE } from "@/data/data-source";
import { shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import { ActivityList } from "./ActivityFeed";
import { ITEM_LABEL, PHASE_META, VOLUNTEER_STATUS_LABEL, pct, urgencyTone } from "./hud-utils";

import type { Delivery, DonationCentre, EntityKind, SelectedEntity, Shelter, Volunteer } from "@/types/domain";

const KIND_LABEL: Record<EntityKind, string> = {
  shelter: "Shelter",
  centre: "Collection centre",
  delivery: "Delivery run",
  volunteer: "Volunteer",
};

/* ------------------------------------------------------------------------ */
/* Small building blocks                                                     */
/* ------------------------------------------------------------------------ */

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="px-4 pb-1.5 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">{children}</h3>
  );
}

function Meter({ value, tone = "bg-sky-400" }: { value: number; tone?: string }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
      <div className={cn("h-full rounded-full", tone)} style={{ width: `${value}%` }} />
    </div>
  );
}

function EntityLink({ entity, children }: { entity: NonNullable<SelectedEntity>; children: React.ReactNode }) {
  const selectEntity = useVillageStore((s) => s.selectEntity);
  return (
    <button
      type="button"
      onClick={() => selectEntity(entity)}
      className="cursor-pointer text-left text-slate-200 underline decoration-white/15 underline-offset-2 hover:text-white hover:decoration-white/40"
    >
      {children}
    </button>
  );
}

/** A van in a list, with its live simulation phase. */
function VanRow({ delivery }: { delivery: Delivery }) {
  const phase = PHASE_META[useVillageStore((s) => s.simStatus[delivery.id]?.phase ?? "waiting")];
  return (
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <EntityLink entity={{ kind: "delivery", id: delivery.id }}>{delivery.vehicleLabel}</EntityLink>
      <span className={cn("flex items-center gap-1.5", phase.tone)}>
        <span className={cn("size-1.5 rounded-full", phase.dot)} aria-hidden />
        {phase.label}
      </span>
    </div>
  );
}

function FactRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-slate-400">{label}</dt>
      <dd className="min-w-0 truncate text-right text-slate-200">{children}</dd>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Entity detail views                                                       */
/* ------------------------------------------------------------------------ */

function ShelterDetail({ shelter }: { shelter: Shelter }) {
  const deliveries = useVillageStore((s) => s.deliveries);
  const tone = urgencyTone(shelterUrgency(shelter));
  const inbound = deliveries.filter((d) => d.shelterId === shelter.id);
  const occ = pct(shelter.occupancy, shelter.capacity);

  return (
    <div className="space-y-4 px-4 pb-4">
      <p className={cn("rounded-md bg-white/[0.04] px-2.5 py-2 text-[11.5px] leading-snug", tone.text)}>
        {urgencyReason(shelter)}
      </p>
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-slate-400">Occupancy</span>
          <span className="num  text-slate-200">
            {shelter.occupancy}
            <span className="text-slate-400"> / {shelter.capacity} beds</span>
          </span>
        </div>
        <Meter value={occ} tone={occ >= 90 ? "bg-amber-400" : "bg-sky-400"} />
      </div>

      <div className="space-y-3">
        <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">Open needs</p>
        {shelter.demands.map((demand) => {
          const remaining = Math.max(0, demand.requestedQty - demand.fulfilledQty);
          return (
            <div key={demand.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-slate-200">{demand.label}</span>
                <span className={cn("num ", remaining > 0 ? tone.text : "text-emerald-300")}>
                  {remaining > 0 ? `${remaining} short` : "Met"}
                </span>
              </div>
              <Meter value={pct(demand.fulfilledQty, demand.requestedQty)} tone={tone.bar} />
              <p className="num text-[10px]  text-slate-400">
                {demand.fulfilledQty} of {demand.requestedQty} received
              </p>
            </div>
          );
        })}
      </div>

      {inbound.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">Inbound vans</p>
          {inbound.map((d) => (
            <VanRow key={d.id} delivery={d} />
          ))}
        </div>
      )}
    </div>
  );
}

function CentreDetail({ centre }: { centre: DonationCentre }) {
  const deliveries = useVillageStore((s) => s.deliveries);
  const volunteers = useVillageStore((s) => s.volunteers);
  const outbound = deliveries.filter((d) => d.centreId === centre.id);
  const crew = volunteers.filter((v) => v.assignedCentreId === centre.id);
  const events = useVillageStore((s) => s.events);
  const activity = events.filter((e) => e.message.includes(centre.name)).slice(0, 3);

  return (
    <div className="space-y-4 px-4 pb-4">
      <div>
        <div className="flex items-baseline justify-between pb-2 text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">
          <span>Inventory</span>
          <span className="normal-case tracking-normal">available · reserved</span>
        </div>
        <div className="space-y-3">
          {centre.inventory.map((item) => {
            const total = item.availableQty + item.reservedQty;
            return (
              <div key={item.itemType} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-slate-200">{item.label}</span>
                  <span className="num text-xs ">
                    <span className="text-base font-semibold text-white">{item.availableQty}</span>
                    <span className="text-slate-400"> · {item.reservedQty}</span>
                  </span>
                </div>
                <div className="flex h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
                  <div className="h-full bg-sky-400" style={{ width: `${pct(item.availableQty, total)}%` }} />
                  <div className="h-full bg-amber-400/80" style={{ width: `${pct(item.reservedQty, total)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {outbound.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">Assigned vans</p>
          {outbound.map((d) => (
            <VanRow key={d.id} delivery={d} />
          ))}
        </div>
      )}

      {activity.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">Dispatch activity</p>
          <ActivityList events={activity} className="space-y-1.5" />
        </div>
      )}

      {crew.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-400">Assigned volunteers</p>
          {crew.map((v) => (
            <div key={v.id} className="flex items-baseline justify-between gap-2 text-xs">
              <EntityLink entity={{ kind: "volunteer", id: v.id }}>{v.name}</EntityLink>
              <span className="text-slate-400">{VOLUNTEER_STATUS_LABEL[v.status]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DeliveryDetail({ delivery }: { delivery: Delivery }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const status = useVillageStore((s) => s.simStatus[delivery.id]);
  const centre = centres.find((c) => c.id === delivery.centreId);
  const shelter = shelters.find((s) => s.id === delivery.shelterId);
  const phase = PHASE_META[status?.phase ?? "waiting"];
  const progress = Math.round((status?.progress ?? 0) * 100);

  return (
    <div className="space-y-4 px-4 pb-4">
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className={cn("flex items-center gap-1.5 font-semibold", phase.tone)}>
            <span className={cn("size-1.5 rounded-full", phase.dot)} aria-hidden />
            {phase.label}
          </span>
          <span className="num font-semibold text-slate-200">{progress}%</span>
        </div>
        <Meter value={progress} tone="bg-amber-400" />
        <p className="text-[10.5px] leading-relaxed text-slate-400">
          Simulated route along the village roads. Not a live vehicle position.
        </p>
      </div>
      <dl className="text-xs">
        <FactRow label="Driver">
          <EntityLink entity={{ kind: "volunteer", id: delivery.volunteerId }}>{delivery.volunteerName}</EntityLink>
        </FactRow>
        <FactRow label="From">
          {centre ? (
            <EntityLink entity={{ kind: "centre", id: centre.id }}>{centre.name}</EntityLink>
          ) : (
            delivery.centreId
          )}
        </FactRow>
        <FactRow label="To">
          {shelter ? (
            <EntityLink entity={{ kind: "shelter", id: shelter.id }}>{shelter.name}</EntityLink>
          ) : (
            delivery.shelterId
          )}
        </FactRow>
        <FactRow label="Delivery">
          {delivery.status === "DELIVERED" ? (
            <span className="text-emerald-300">Completed</span>
          ) : (
            <span className="text-slate-300">Pending</span>
          )}
        </FactRow>
      </dl>
    </div>
  );
}

function VolunteerDetail({ volunteer }: { volunteer: Volunteer }) {
  const centres = useVillageStore((s) => s.centres);
  const deliveries = useVillageStore((s) => s.deliveries);
  const centre = centres.find((c) => c.id === volunteer.assignedCentreId);
  const run = deliveries.find((d) => d.volunteerId === volunteer.id);
  const activity = useVillageStore((s) => s.peopleStatus[volunteer.id]);
  const stationed = useVillageStore((s) => s.shelters.find((sh) => sh.id === volunteer.stationedAtShelterId));

  return (
    <dl className="px-4 pb-4 text-xs">
      <FactRow label="Now">
        <span className="text-white">{activity?.label ?? "Starting shift"}</span>
      </FactRow>
      <FactRow label="Role">{volunteer.role}</FactRow>
      {stationed && (
        <FactRow label="Stationed at">
          <EntityLink entity={{ kind: "shelter", id: stationed.id }}>{stationed.name}</EntityLink>
        </FactRow>
      )}
      <FactRow label="Assigned to">
        {centre ? (
          <EntityLink entity={{ kind: "centre", id: centre.id }}>{centre.name}</EntityLink>
        ) : (
          <span className="text-slate-400">Standby</span>
        )}
      </FactRow>
      <FactRow label="Current run">
        {run ? (
          <EntityLink entity={{ kind: "delivery", id: run.id }}>{run.vehicleLabel}</EntityLink>
        ) : (
          <span className="text-slate-400">None</span>
        )}
      </FactRow>
    </dl>
  );
}

/* ------------------------------------------------------------------------ */
/* Directory                                                                 */
/* ------------------------------------------------------------------------ */

function DirectoryRow({
  entity,
  active,
  dot,
  title,
  meta,
  metaClass,
}: {
  entity: NonNullable<SelectedEntity>;
  active: boolean;
  dot: string;
  title: string;
  meta: React.ReactNode;
  metaClass?: string;
}) {
  const selectEntity = useVillageStore((s) => s.selectEntity);
  const setHovered = useVillageStore((s) => s.setHoveredEntity);
  const clearHovered = useVillageStore((s) => s.clearHoveredEntity);
  return (
    <li>
      <button
        type="button"
        aria-current={active ? "true" : undefined}
        onClick={() => selectEntity(entity)}
        onMouseEnter={() => setHovered(entity)}
        onMouseLeave={() => clearHovered(entity.kind, entity.id)}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-1.5 text-left text-xs transition-colors",
          active ? "bg-white/[0.07] text-white" : "text-slate-300 hover:bg-white/[0.04]",
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className={cn("size-1.5 shrink-0 rounded-full", dot)} />
          <span className="truncate">{title}</span>
        </span>
        <span className={cn("shrink-0 num text-[11px] ", metaClass ?? "text-slate-400")}>{meta}</span>
      </button>
    </li>
  );
}

function Directory() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const volunteers = useVillageStore((s) => s.volunteers);
  const selected = useVillageStore((s) => s.selectedEntity);
  const simStatus = useVillageStore((s) => s.simStatus);
  const isActive = (kind: EntityKind, id: string) => selected?.kind === kind && selected.id === id;

  return (
    <nav aria-label="Village directory">
      <SectionLabel>Shelters</SectionLabel>
      <ul>
        {shelters.map((s) => {
          const tone = urgencyTone(shelterUrgency(s));
          return (
            <DirectoryRow
              key={s.id}
              entity={{ kind: "shelter", id: s.id }}
              active={isActive("shelter", s.id)}
              dot={tone.dot}
              title={s.name}
              meta={tone.label}
              metaClass={tone.text}
            />
          );
        })}
      </ul>
      <SectionLabel>Collection centres</SectionLabel>
      <ul>
        {centres.map((c) => {
          const blankets = c.inventory.find((i) => i.itemType === "THERMAL_BLANKET")?.availableQty ?? 0;
          return (
            <DirectoryRow
              key={c.id}
              entity={{ kind: "centre", id: c.id }}
              active={isActive("centre", c.id)}
              dot="bg-sky-300"
              title={c.name}
              meta={`${blankets} blankets`}
            />
          );
        })}
      </ul>
      <SectionLabel>Fleet</SectionLabel>
      <ul>
        {deliveries.map((d) => {
          const phase = PHASE_META[simStatus[d.id]?.phase ?? "waiting"];
          return (
            <DirectoryRow
              key={d.id}
              entity={{ kind: "delivery", id: d.id }}
              active={isActive("delivery", d.id)}
              dot={phase.dot}
              title={d.vehicleLabel}
              meta={phase.label}
              metaClass={phase.tone}
            />
          );
        })}
      </ul>
      <SectionLabel>Volunteers</SectionLabel>
      <ul className="pb-2">
        {volunteers.map((v) => (
          <DirectoryRow
            key={v.id}
            entity={{ kind: "volunteer", id: v.id }}
            active={isActive("volunteer", v.id)}
            dot="bg-slate-300"
            title={v.name}
            meta={VOLUNTEER_STATUS_LABEL[v.status]}
          />
        ))}
      </ul>
    </nav>
  );
}

/* ------------------------------------------------------------------------ */
/* Inspector shell                                                           */
/* ------------------------------------------------------------------------ */

function useSelectedRecord() {
  const selected = useVillageStore((s) => s.selectedEntity);
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const volunteers = useVillageStore((s) => s.volunteers);

  if (!selected) return null;
  switch (selected.kind) {
    case "shelter": {
      const record = shelters.find((s) => s.id === selected.id);
      return record ? { kind: "shelter" as const, record } : null;
    }
    case "centre": {
      const record = centres.find((c) => c.id === selected.id);
      return record ? { kind: "centre" as const, record } : null;
    }
    case "delivery": {
      const record = deliveries.find((d) => d.id === selected.id);
      return record ? { kind: "delivery" as const, record } : null;
    }
    case "volunteer": {
      const record = volunteers.find((v) => v.id === selected.id);
      return record ? { kind: "volunteer" as const, record } : null;
    }
  }
}

function DeliveryPhaseBadge({ id }: { id: string }) {
  const phase = useVillageStore((s) => s.simStatus[id]?.phase ?? "waiting");
  const meta = PHASE_META[phase];
  return <span className={meta.tone}>{meta.label}</span>;
}

function SelectionHeader({ selection }: { selection: NonNullable<ReturnType<typeof useSelectedRecord>> }) {
  const focusEntity = useVillageStore((s) => s.focusEntity);
  const selectEntity = useVillageStore((s) => s.selectEntity);

  let subtitle = "";
  let status: React.ReactNode = null;
  let title = "";
  switch (selection.kind) {
    case "shelter": {
      const tone = urgencyTone(shelterUrgency(selection.record));
      title = selection.record.name;
      subtitle = selection.record.district;
      status = (
        <span className={cn("flex items-center gap-1.5", tone.text)}>
          <span className={cn("size-1.5 rounded-full", tone.dot)} />
          {tone.label} need
        </span>
      );
      break;
    }
    case "centre":
      title = selection.record.name;
      subtitle = selection.record.district;
      status = <span className="text-slate-400">{selection.record.status === "LOW_STOCK" ? "Low stock" : "Open"}</span>;
      break;
    case "delivery":
      title = selection.record.vehicleLabel;
      subtitle = `${selection.record.quantity} ${ITEM_LABEL[selection.record.itemType]}`;
      status = <DeliveryPhaseBadge id={selection.record.id} />;
      break;
    case "volunteer":
      title = selection.record.name;
      subtitle = selection.record.role;
      status = <span className="text-slate-400">{VOLUNTEER_STATUS_LABEL[selection.record.status]}</span>;
      break;
  }

  return (
    <div className="px-4 pb-3 pt-4">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-slate-400">{KIND_LABEL[selection.kind]}</span>
        {status}
      </div>
      <div className="mt-1 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-display text-[15px] font-semibold leading-snug text-white">{title}</h2>
          <p className="truncate text-xs text-slate-400">{subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
          <button
            type="button"
            onClick={() => focusEntity({ kind: selection.kind, id: selection.record.id })}
            aria-label="Frame in view"
            title="Frame in view"
            className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
          >
            <Crosshair className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => selectEntity(null)}
            aria-label="Clear selection"
            title="Clear selection"
            className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function SelectionBody({ selection }: { selection: NonNullable<ReturnType<typeof useSelectedRecord>> }) {
  switch (selection.kind) {
    case "shelter":
      return <ShelterDetail shelter={selection.record} />;
    case "centre":
      return <CentreDetail centre={selection.record} />;
    case "delivery":
      return <DeliveryDetail delivery={selection.record} />;
    case "volunteer":
      return <VolunteerDetail volunteer={selection.record} />;
  }
}

type InspectorTab = "details" | "directory" | "activity";

function TabButton({
  id,
  active,
  onSelect,
  children,
}: {
  id: InspectorTab;
  active: boolean;
  onSelect: (id: InspectorTab) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={`inspector-tab-${id}`}
      aria-selected={active}
      aria-controls="inspector-panel"
      onClick={() => onSelect(id)}
      className={cn(
        "relative cursor-pointer px-1 py-2.5 text-xs transition-colors",
        active ? "font-medium text-white" : "text-slate-400 hover:text-slate-200",
      )}
    >
      {children}
      {active && <span className="absolute inset-x-0 -bottom-px h-px bg-sky-300" aria-hidden />}
    </button>
  );
}

export function Inspector() {
  const isHudOpen = useVillageStore((s) => s.isHudOpen);
  const setHudOpen = useVillageStore((s) => s.setHudOpen);
  const selectedEntity = useVillageStore((s) => s.selectedEntity);
  const selection = useSelectedRecord();
  const [tab, setTab] = React.useState<InspectorTab>("details");

  // A new selection always brings its details forward. Adjusting state during
  // render (keyed on the selection) avoids an extra effect-driven render pass.
  const selectionKey = selectedEntity ? `${selectedEntity.kind}:${selectedEntity.id}` : null;
  const [lastSelectionKey, setLastSelectionKey] = React.useState(selectionKey);
  if (selectionKey !== lastSelectionKey) {
    setLastSelectionKey(selectionKey);
    if (selectionKey) setTab("details");
  }

  if (!isHudOpen) {
    return (
      <button
        type="button"
        onClick={() => setHudOpen(true)}
        data-hud-panel
        className="glass animate-panel-in pointer-events-auto flex max-w-full cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition-colors hover:text-white"
        aria-expanded="false"
      >
        <PanelRightOpen className="hidden size-3.5 text-slate-400 md:block" />
        <span className="font-medium">Inspector</span>
        {selection && (
          <span className="truncate text-slate-400">
            · {"name" in selection.record ? selection.record.name : selection.record.vehicleLabel}
          </span>
        )}
        <ChevronUp className="size-3.5 text-slate-400 md:hidden" />
      </button>
    );
  }

  return (
    <aside
      aria-label="Inspector"
      data-hud-panel
      className="glass animate-panel-in pointer-events-auto flex max-h-full w-full flex-col overflow-hidden rounded-xl"
    >
      <div className="flex items-center justify-between border-b border-white/[0.06] pl-4 pr-2">
        <div role="tablist" aria-label="Inspector views" className="flex items-center gap-4">
          <TabButton id="details" active={tab === "details"} onSelect={setTab}>
            Details
          </TabButton>
          <TabButton id="directory" active={tab === "directory"} onSelect={setTab}>
            Directory
          </TabButton>
          <span className="lg:hidden">
            <TabButton id="activity" active={tab === "activity"} onSelect={setTab}>
              Activity
            </TabButton>
          </span>
        </div>
        <button
          type="button"
          onClick={() => setHudOpen(false)}
          aria-label="Collapse inspector"
          aria-expanded="true"
          className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
        >
          <PanelRightClose className="hidden size-3.5 md:block" />
          <ChevronDown className="size-4 md:hidden" />
        </button>
      </div>

      <div
        id="inspector-panel"
        role="tabpanel"
        aria-labelledby={`inspector-tab-${tab}`}
        // Re-keyed on tab and selection so swapped content fades in gently.
        key={`${tab}:${selectionKey ?? "none"}`}
        className="animate-fade-in min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {tab === "details" &&
          (selection ? (
            <>
              <SelectionHeader selection={selection} />
              <SelectionBody selection={selection} />
            </>
          ) : (
            <div className="space-y-2 px-4 py-4 text-xs leading-relaxed text-slate-400">
              <p>Select a shelter, collection centre, van or volunteer in the village to see its details.</p>
              <button
                type="button"
                onClick={() => setTab("directory")}
                className="cursor-pointer text-sky-300 hover:text-sky-200"
              >
                Browse the directory
              </button>
            </div>
          ))}
        {tab === "directory" && <Directory />}
        {tab === "activity" && <ActivityList limit={8} className="px-4 py-3.5" />}
      </div>

      <div className="border-t border-white/[0.06] px-4 py-2 text-[10px] leading-relaxed text-slate-400">
        {DATA_SOURCE.label} · {DATA_SOURCE.detail}
      </div>
    </aside>
  );
}
