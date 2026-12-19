import { useRouterState } from "@tanstack/react-router";
import { CircleHelp, Compass, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { normalizePath } from "@/lib/site";
import { TOURS, readTourOutcome, resetTours, tourForPath, type TourId } from "@/lib/tours";
import { cn } from "@/lib/utils";

import { useTourStore } from "./tour-store";

import type { ReactNode } from "react";

/**
 * Help: replay the welcome tour, tour the current page, or reset tour
 * progress. A disclosure rather than an ARIA menu: plain buttons in a panel
 * that Tab reaches in order, closed with Esc or a click outside.
 */
export function HelpMenu({
  tone = "page",
  extra,
  className,
  compactLabel = false,
}: {
  tone?: "page" | "scene";
  extra?: ReactNode;
  className?: string;
  /** Icon only below 1700px, where the village toolbar is full. The name stays for assistive tech. */
  compactLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const pathname = normalizePath(useRouterState({ select: (s) => s.location.pathname }));
  const start = useTourStore((s) => s.start);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pageTour = tourForPath(pathname);
  const scene = tone === "scene";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (id: TourId) => {
    setOpen(false);
    start(id);
  };

  const item = cn(
    "tap flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px]",
    scene ? "text-slate-100 hover:bg-white/[0.07]" : "text-ink hover:bg-sunken",
  );
  const sub = scene ? "text-slate-400" : "text-ink-3";

  return (
    <div ref={rootRef} className={cn("relative", className)} data-tour="help">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setResetDone(false);
          setOpen((v) => !v);
        }}
        className={cn(
          "tap inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[14px] font-medium transition-colors",
          scene ? "text-slate-200 hover:bg-white/[0.08] hover:text-white" : "text-ink-2 hover:bg-sunken hover:text-ink",
          open && (scene ? "bg-white/[0.1] text-white" : "bg-sunken text-ink"),
        )}
      >
        <CircleHelp className="size-4" aria-hidden />
        <span className={cn(compactLabel && "max-[1699px]:sr-only")}>Help</span>
      </button>
      {open && (
        <div
          id={panelId}
          className={cn(
            "animate-fade-in absolute right-0 top-[calc(100%+6px)] z-[80] w-72 rounded-lg border p-1.5 shadow-[var(--shadow-pop)]",
            scene ? "border-white/10 bg-[#0e1a2e]" : "border-line bg-surface",
          )}
        >
          {pageTour && (
            <button type="button" className={item} onClick={() => run(pageTour)}>
              <Compass className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Take a guided tour of this page
                <span className={cn("block text-[13px]", sub)}>
                  {TOURS[pageTour].title} · {TOURS[pageTour].steps.length} steps
                  {readTourOutcome(pageTour) === "done" ? " · seen" : ""}
                </span>
              </span>
            </button>
          )}
          <button type="button" className={item} onClick={() => run("welcome")}>
            <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Welcome tour
              <span className={cn("block text-[13px]", sub)}>What Blanket Run does and where things are</span>
            </span>
          </button>
          {extra}
          <button
            type="button"
            className={item}
            onClick={() => {
              resetTours();
              setResetDone(true);
            }}
          >
            <RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Reset tour progress
              <span role="status" className={cn("block text-[13px]", sub)}>
                {resetDone ? "Done. Tours will be offered again." : "Offer every tour again"}
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
