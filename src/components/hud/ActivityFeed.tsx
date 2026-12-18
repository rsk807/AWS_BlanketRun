"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useVillageStore } from "@/store/village-store";
import { DATA_SOURCE } from "@/data/data-source";
import { cn } from "@/lib/utils";
import { EVENT_TONE } from "./hud-utils";

export function ActivityList({ limit, className }: { limit?: number; className?: string }) {
  const events = useVillageStore((s) => s.events);
  const visible = limit ? events.slice(0, limit) : events;

  if (visible.length === 0) {
    return <p className={cn("text-xs text-slate-500", className)}>No activity yet.</p>;
  }

  return (
    <ol className={cn("space-y-2", className)}>
      {visible.map((evt) => {
        const tone = EVENT_TONE[evt.type];
        return (
          <li key={evt.id} className="grid grid-cols-[2.6rem_1fr] gap-x-2 text-xs leading-snug">
            <time className="pt-px font-mono text-[11px] tabular-nums text-slate-500">{evt.timestamp}</time>
            <p className="text-slate-300">
              <span className={cn("mr-1.5 inline-block size-1.5 -translate-y-px rounded-full", tone.dot)} aria-hidden />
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
  const [open, setOpen] = useState(false);
  const latest = useVillageStore((s) => s.events[0]);

  return (
    <section
      aria-label="Recent activity"
      data-hud-panel
      className="hud-surface pointer-events-auto w-[360px] max-w-full overflow-hidden rounded-lg"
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
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500">{latest.timestamp}</span>
            <span className="truncate">{latest.message}</span>
          </span>
        ) : (
          <span className="flex-1 text-[10px] text-slate-500">{DATA_SOURCE.label}</span>
        )}
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-slate-500" />
        ) : (
          <ChevronUp className="size-3.5 shrink-0 text-slate-500" />
        )}
      </button>
      {open && <ActivityList limit={5} className="border-t border-white/[0.06] px-3.5 py-3" />}
    </section>
  );
}
