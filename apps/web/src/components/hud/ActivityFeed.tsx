import { ChevronDown, ChevronUp } from "lucide-react";
import React, { useState } from "react";

import { EventTime } from "@/components/ui/local-time";
import { useDataSource } from "@/lib/use-data-source";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import { EVENT_TONE } from "./hud-utils";

import type { ActivityEvent } from "@/types/domain";

const PAGE_DOT: Record<ActivityEvent["type"], string> = {
  DISPATCH: "bg-hold",
  ALERT: "bg-short",
  RESERVATION: "bg-route",
  DELIVERY: "bg-ok",
};

export function ActivityList({
  limit,
  className,
  events: given,
  variant = "page",
}: {
  limit?: number;
  className?: string;
  /** Show these events instead of the whole log (e.g. one depot's dispatches). */
  events?: ActivityEvent[];
  /** "scene" for the night HUD over the 3D village, "page" for workspace pages. */
  variant?: "scene" | "page";
}) {
  const scene = variant === "scene";
  const all = useVillageStore((s) => s.events);
  const events = given ?? all;
  const visible = limit ? events.slice(0, limit) : events;

  if (visible.length === 0) {
    return <p className={cn("text-xs", scene ? "text-slate-400" : "text-ink-3", className)}>No activity yet.</p>;
  }

  return (
    <ol className={cn("space-y-2", className)}>
      {visible.map((evt) => {
        const tone = EVENT_TONE[evt.type];
        return (
          <li key={evt.id} className="grid grid-cols-[3.9rem_1fr] gap-x-2 text-xs leading-snug">
            <EventTime event={evt} className={cn("mono pt-px text-[12px]", scene ? "text-slate-400" : "text-ink-3")} />
            <p className={scene ? "text-slate-300" : "text-ink-2"}>
              <span
                className={cn(
                  "mr-1.5 inline-block size-1.5 -translate-y-px rounded-full",
                  scene ? tone.dot : PAGE_DOT[evt.type],
                )}
                aria-hidden
              />
              <span className="sr-only">{tone.label}: </span>
              {evt.message}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Desktop activity panel. Collapsed it shows only the latest event so the
 * village stays the focus; on smaller screens the list lives in the inspector.
 */
export function ActivityFeed() {
  const DATA_SOURCE = useDataSource();
  const [open, setOpen] = useState(false);
  const latest = useVillageStore((s) => s.events[0]);

  return (
    <section
      aria-label="Recent activity"
      data-hud-panel
      className="glass pointer-events-auto w-[360px] max-w-full overflow-hidden rounded-xl"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs"
      >
        <span className="shrink-0 font-medium text-slate-200">Activity</span>
        {!open && latest ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 text-slate-400">
            <EventTime event={latest} className="num shrink-0 text-[12px] text-slate-400" />
            <span className="truncate">{latest.message}</span>
          </span>
        ) : (
          <span className="flex-1 text-[11px] text-slate-400">{DATA_SOURCE.label}</span>
        )}
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-slate-400" />
        ) : (
          <ChevronUp className="size-3.5 shrink-0 text-slate-400" />
        )}
      </button>
      {open && (
        <ActivityList variant="scene" limit={5} className="animate-fade-in border-t border-white/[0.06] px-3.5 py-3" />
      )}
    </section>
  );
}
