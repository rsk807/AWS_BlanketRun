import { useNavigate } from "@tanstack/react-router";
import { Box } from "lucide-react";

import { PHASE_META } from "@/components/hud/hud-utils";
import { LiveClock } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { SimPhase } from "@/simulation/traffic";
import type { SelectedEntity, ShelterUrgency } from "@/types/domain";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/**
 * Shared building blocks for the workspace pages: one header pattern, flat
 * sections divided by hairlines, a single-level metric strip, and status
 * text that always pairs colour with a word.
 */

export function ViewHeader({ title, purpose, actions }: { title: string; purpose: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[28px] font-medium leading-tight text-ink">{title}</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-ink-2">{purpose}</p>
      </div>
      <div className="flex items-center gap-3">
        {actions}
        <span className="flex flex-col items-end leading-none">
          <LiveClock className="num text-[14px] font-medium text-ink" />
          <span className="mt-1 text-[12px] text-ink-3">Your local time</span>
        </span>
      </div>
    </header>
  );
}

/** A flat section: title row, hairline, content. No nested cards. */
export function Panel({
  title,
  meta,
  children,
  className,
  bodyClassName,
  id,
  tour,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  /** `data-tour` anchor for guided tours. */
  tour?: string;
}) {
  return (
    <section
      id={id}
      data-tour={tour}
      aria-labelledby={id ? `${id}-title` : undefined}
      className={cn("flex min-w-0 scroll-mt-20 flex-col rounded-lg border border-line bg-surface", className)}
    >
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line px-4 py-2">
        <h2 id={id ? `${id}-title` : undefined} className="text-[16px] font-medium text-ink">
          {title}
        </h2>
        {meta && <div className="text-[13px] text-ink-3">{meta}</div>}
      </div>
      <div className={cn("min-w-0 flex-1 px-4 py-3", bodyClassName)}>{children}</div>
    </section>
  );
}

export type Tone = "short" | "hold" | "route" | "ok" | "change" | "neutral";

export const TONE_TEXT: Record<Tone, string> = {
  short: "text-short",
  hold: "text-hold",
  route: "text-route",
  ok: "text-ok",
  change: "text-change",
  neutral: "text-ink",
};

export const TONE_DOT: Record<Tone, string> = {
  short: "bg-short",
  hold: "bg-hold",
  route: "bg-route",
  ok: "bg-ok",
  change: "bg-change",
  neutral: "bg-ink-3",
};

export const TONE_SOFT: Record<Tone, string> = {
  short: "bg-short-soft text-short",
  hold: "bg-hold-soft text-hold",
  route: "bg-route-soft text-route",
  ok: "bg-ok-soft text-ok",
  change: "bg-change-soft text-change",
  neutral: "bg-sunken text-ink-2",
};

/**
 * Figures stay in ink. Only a shortage turns red; "waiting for someone"
 * (the hold tone) is marked with the lit-window square beside the label,
 * so a number never changes colour just to look busy.
 */
export function figureClass(tone: Tone) {
  return tone === "short" ? "text-short" : "text-ink";
}

export function Lit({ className }: { className?: string }) {
  return <span aria-hidden className={cn("lit", className)} />;
}

export function Metric({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="flex items-center gap-2 truncate text-[13px] text-ink-3">
        {tone === "hold" && <Lit />}
        {label}
      </p>
      <p className={cn("num mt-1 text-[24px] font-semibold leading-tight", figureClass(tone))}>{value}</p>
      {sub && <p className="truncate text-[13px] text-ink-3">{sub}</p>}
    </div>
  );
}

/** Single-level KPI band divided by hairlines. */
export function MetricStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "mb-5 grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-surface sm:grid-cols-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none [&>*]:border-line max-lg:[&>*]:border-b lg:[&>*+*]:border-l",
        className,
      )}
    >
      {children}
    </div>
  );
}

export const URGENCY_TONE: Record<ShelterUrgency, { tone: Tone; label: string }> = {
  CRITICAL: { tone: "short", label: "Critical" },
  HIGH: { tone: "hold", label: "High" },
  MEDIUM: { tone: "route", label: "Elevated" },
  LOW: { tone: "ok", label: "Normal" },
};

export function StatusText({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium",
        TONE_TEXT[tone],
        className,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}

export function UrgencyBadge({ urgency, suffix }: { urgency: ShelterUrgency; suffix?: string }) {
  const { tone, label } = URGENCY_TONE[urgency];
  return (
    <StatusText tone={tone}>
      {label}
      {suffix}
    </StatusText>
  );
}

const PHASE_TONE: Record<SimPhase, Tone> = {
  waiting: "neutral",
  outbound: "hold",
  unloading: "route",
  returning: "ok",
  parked: "neutral",
};

export function PhaseBadge({ phase }: { phase: SimPhase }) {
  return <StatusText tone={PHASE_TONE[phase]}>{PHASE_META[phase].label}</StatusText>;
}

export function Bar({
  value,
  tone = "route",
  className,
  label,
}: {
  value: number;
  tone?: Tone;
  className?: string;
  label?: string;
}) {
  return (
    <div
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-sunken", className)}
      role={label ? "meter" : undefined}
      aria-label={label}
      aria-valuenow={label ? Math.round(value) : undefined}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-500", TONE_DOT[tone])}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

/** Opens the 3D village with an entity selected and in view. */
export function useShowInVillage() {
  const navigate = useNavigate();
  return (entity: NonNullable<SelectedEntity>) => {
    useVillageStore.getState().selectEntity(entity, { focus: false });
    void navigate({ to: "/village" });
  };
}

export function ShowInVillage({
  entity,
  label = "Show in the 3D village",
  withText = false,
}: {
  entity: NonNullable<SelectedEntity>;
  label?: string;
  /** Show a visible "3D village" label next to the icon. */
  withText?: boolean;
}) {
  const show = useShowInVillage();
  if (withText)
    return (
      <button
        type="button"
        onClick={() => show(entity)}
        aria-label={label}
        className="tap inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] font-medium text-ink hover:bg-sunken"
      >
        <Box className="size-3.5" aria-hidden />
        Show in 3D
      </button>
    );
  return (
    <button
      type="button"
      onClick={() => show(entity)}
      title={label}
      aria-label={label}
      className="tap inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-sunken hover:text-route"
    >
      <Box className="size-3.5" />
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
        "flex shrink-0 items-center justify-center rounded-full bg-sunken font-medium text-ink ring-2",
        size === "lg" ? "size-11 text-sm" : "size-8 text-[12px]",
      )}
      style={{ ["--tw-ring-color" as string]: color }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

export function Button({
  children,
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger" }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "tap inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-accent-ink hover:opacity-90",
        variant === "secondary" && "border border-line-strong bg-surface text-ink hover:bg-sunken",
        variant === "ghost" && "text-ink-2 hover:bg-sunken hover:text-ink",
        variant === "danger" && "border border-line-strong bg-surface text-short hover:bg-short-soft",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Notice explaining where the numbers come from. Shown once per page, near the top. */
export function SourceNotice({ children }: { children: ReactNode }) {
  return (
    <p className="mb-5 flex items-start gap-2 rounded-md border border-line bg-sunken px-3 py-2 text-[13px] leading-relaxed text-ink-2">
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
