import { useNavigate } from "@tanstack/react-router";
import { MapPin } from "lucide-react";

import { PHASE_META, urgencyTone } from "@/components/hud/hud-utils";
import { LiveClock } from "@/components/ui/local-time";
import { DATA_SOURCE } from "@/data/data-source";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { SimPhase } from "@/simulation/traffic";
import type { SelectedEntity, ShelterUrgency } from "@/types/domain";
import type { ReactNode } from "react";

/**
 * Shared building blocks for the Operations, Volunteers and Concurrency views,
 * so all three read as views of the same Blanket Run environment: the same
 * header, glass panels, metrics, status dots and progress bars as the village.
 */

/** Compact page header: view name, title, one-line purpose, live status. */
export function ViewHeader({ view, title, purpose }: { view: string; title: string; purpose: string }) {
  const paused = useVillageStore((s) => s.simPaused);
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <p className="eyebrow">{view}</p>
        <h1 className="mt-1 text-[1.65rem] font-extrabold leading-tight tracking-[-0.025em] text-white sm:text-[1.85rem]">
          {title}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">{purpose}</p>
      </div>
      <div className="glass flex items-center gap-3 rounded-xl px-3.5 py-2 text-xs">
        <span className="flex flex-col leading-none">
          <LiveClock className="num text-[13px] font-bold text-white" />
          <span className="mt-1 text-[10px] font-medium text-slate-400">Local time</span>
        </span>
        <span className="h-6 w-px bg-white/10" aria-hidden />
        <span className="flex items-center gap-1.5 text-slate-300" title={DATA_SOURCE.detail}>
          <span className={cn("size-1.5 rounded-full", paused ? "bg-slate-400" : "bg-emerald-400")} aria-hidden />
          {paused ? "Simulation paused" : "Simulation running"}
        </span>
      </div>
    </header>
  );
}

/** Glass section with a compact header row. */
export function Panel({
  title,
  meta,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("glass flex min-w-0 flex-col overflow-hidden rounded-xl", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-2.5">
        <h2 className="text-[13px] font-bold tracking-[-0.01em] text-white">{title}</h2>
        {meta && <div className="text-[11px] text-slate-400">{meta}</div>}
      </div>
      <div className={cn("min-w-0 flex-1 px-4 py-3", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Metric({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  tone?: "critical" | "amber" | "ice";
}) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="truncate text-[11px] font-medium text-slate-400">{label}</p>
      <p
        className={cn(
          "num mt-0.5 text-[1.45rem] font-extrabold leading-tight",
          tone === "critical"
            ? "text-red-300"
            : tone === "amber"
              ? "text-amber-300"
              : tone === "ice"
                ? "text-sky-300"
                : "text-white",
        )}
      >
        {value}
      </p>
      {sub && <p className="truncate text-[11px] text-slate-400">{sub}</p>}
    </div>
  );
}

export function MetricStrip({ children }: { children: ReactNode }) {
  return (
    <div className="glass mb-4 grid grid-cols-2 divide-white/[0.06] overflow-hidden rounded-xl sm:grid-cols-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none lg:divide-x max-sm:[&>*:nth-child(n+3)]:border-t max-sm:[&>*:nth-child(n+3)]:border-white/[0.06]">
      {children}
    </div>
  );
}

export function UrgencyBadge({ urgency, suffix }: { urgency: ShelterUrgency; suffix?: string }) {
  const tone = urgencyTone(urgency);
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-semibold", tone.text)}>
      <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden />
      {tone.label}
      {suffix}
    </span>
  );
}

export function PhaseBadge({ phase }: { phase: SimPhase }) {
  const meta = PHASE_META[phase];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-semibold", meta.tone)}>
      <span className={cn("size-1.5 rounded-full", meta.dot)} aria-hidden />
      {meta.label}
    </span>
  );
}

export function Bar({ value, tone = "bg-sky-400", className }: { value: number; tone?: string; className?: string }) {
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-white/[0.07]", className)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", tone)} style={{ width: `${value}%` }} />
    </div>
  );
}

/** Opens the village and brings an entity into view there. */
export function useShowInVillage() {
  const navigate = useNavigate();
  return (entity: NonNullable<SelectedEntity>) => {
    useVillageStore.getState().focusEntity(entity);
    void navigate({ to: "/" });
  };
}

export function ShowInVillage({
  entity,
  label = "Show in village",
}: {
  entity: NonNullable<SelectedEntity>;
  label?: string;
}) {
  const show = useShowInVillage();
  return (
    <button
      type="button"
      onClick={() => show(entity)}
      title={label}
      aria-label={label}
      className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-sky-200"
    >
      <MapPin className="size-3.5" />
    </button>
  );
}

/** Initials avatar ringed in the volunteer's coat colour, as seen in the village. */
export function Avatar({ name, color, size = "md" }: { name: string; color: string; size?: "md" | "lg" }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-white/[0.06] font-bold text-white ring-2",
        size === "lg" ? "size-11 text-sm" : "size-8 text-[11px]",
      )}
      style={{ ["--tw-ring-color" as string]: color }}
      aria-hidden
    >
      {initials}
    </span>
  );
}
