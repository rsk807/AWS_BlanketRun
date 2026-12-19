import { useNavigate, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { revealInPanels } from "@/components/layout/WorkspacePanel";
import { normalizePath } from "@/lib/site";
import { TOURS } from "@/lib/tours";
import { cn } from "@/lib/utils";

import { useTourStore } from "./tour-store";

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 6;
const GAP = 12;
const POPOVER_WIDTH = 360;

function visibleTarget(name: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(name)}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Shows the active tour step: a ring around the highlighted control and a
 * non-modal card beside it. The page stays usable underneath. Keyboard: Esc
 * skips, the arrow keys move between steps; focus moves to each step's title.
 */
export function TourHost() {
  const active = useTourStore((s) => s.active);
  const stepIndex = useTourStore((s) => s.step);
  const go = useTourStore((s) => s.go);
  const finish = useTourStore((s) => s.finish);
  const pathname = normalizePath(useRouterState({ select: (s) => s.location.pathname }));
  const navigate = useNavigate();
  const [box, setBox] = useState<Box | null>(null);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(180);

  const tour = active ? TOURS[active] : null;
  const step = tour?.steps[stepIndex] ?? null;
  const onPage = !!tour && pathname === tour.path;

  // A tour started from another page goes to its page first.
  useEffect(() => {
    if (tour && !onPage) void navigate({ to: tour.path });
  }, [tour, onPage, navigate]);

  const measure = useCallback(() => {
    setViewport({ w: window.innerWidth, h: window.innerHeight });
    const el = step?.target ? visibleTarget(step.target) : null;
    if (!el) return setBox(null);
    const r = el.getBoundingClientRect();
    setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [step]);

  // Bring the target into view, then keep the ring on it while the page moves.
  useEffect(() => {
    if (!step || !onPage) return;
    let raf = 0;
    let tries = 0;
    const settle = () => {
      const el = step.target ? visibleTarget(step.target) : null;
      // A target inside a collapsed panel: open the panel; the retry below finds it once it's visible.
      if (step.target && !el) {
        const hidden = document.querySelector(`[data-tour="${CSS.escape(step.target)}"]`);
        if (hidden) revealInPanels(hidden);
      }
      // Lazy pages (the map, the village) may render their controls a moment later.
      if (step.target && !el && tries++ < 20) {
        raf = window.setTimeout(settle, 150);
        return;
      }
      el?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      measure();
      window.setTimeout(measure, 350);
    };
    settle();
    let frame = 0;
    const onMove = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.clearTimeout(raf);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [step, onPage, measure]);

  useEffect(() => {
    if (step && onPage) titleRef.current?.focus();
  }, [step, onPage]);

  useLayoutEffect(() => {
    if (cardRef.current) setCardHeight(cardRef.current.offsetHeight);
  }, [step, box, viewport.w]);

  useEffect(() => {
    if (!tour) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish("skipped");
      } else if (!typing && e.key === "ArrowRight") go(stepIndex + 1);
      else if (!typing && e.key === "ArrowLeft") go(stepIndex - 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tour, stepIndex, go, finish]);

  if (!tour || !step || !onPage) return null;

  const total = tour.steps.length;
  const last = stepIndex === total - 1;
  const phone = viewport.w > 0 && viewport.w < 640;
  const width = Math.min(POPOVER_WIDTH, viewport.w - 24);

  let style: React.CSSProperties;
  if (phone) {
    style = { left: 12, right: 12, bottom: 12 };
  } else if (box) {
    const below = box.top + box.height + GAP;
    const fitsBelow = below + cardHeight < viewport.h - 12;
    const above = box.top - GAP - cardHeight;
    const top = fitsBelow ? below : above > 12 ? above : Math.max(12, viewport.h - cardHeight - 12);
    const left = Math.min(Math.max(12, box.left), viewport.w - width - 12);
    style = { top, left, width };
  } else {
    style = { top: Math.max(12, (viewport.h - cardHeight) / 2), left: (viewport.w - width) / 2, width };
  }

  return (
    <>
      {box && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[90] rounded-xl ring-2 ring-accent transition-[top,left,width,height] duration-200 motion-reduce:transition-none"
          style={{ ...box, boxShadow: "0 0 0 6px color-mix(in oklab, var(--accent) 22%, transparent)" }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-step-title"
        aria-describedby="tour-step-body"
        className="animate-panel-in fixed z-[95] rounded-xl border border-line bg-surface p-4 text-ink shadow-[var(--shadow-pop)]"
        style={style}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="eyebrow">
            {tour.title} · {stepIndex + 1} of {total}
          </p>
          <button
            type="button"
            onClick={() => finish("skipped")}
            className="tap -m-1.5 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
            aria-label="Skip tour"
          >
            <X className="size-4" />
          </button>
        </div>
        <h2 id="tour-step-title" ref={titleRef} tabIndex={-1} className="mt-1 text-[16px] font-semibold outline-none">
          {step.title}
        </h2>
        <p id="tour-step-body" className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
          {step.body}
        </p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="flex gap-1" aria-hidden>
            {tour.steps.map((s, i) => (
              <span
                key={s.title}
                className={cn("h-1.5 rounded-full", i === stepIndex ? "w-4 bg-accent" : "w-1.5 bg-line-strong")}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => go(stepIndex - 1)}
                className="tap inline-flex h-9 cursor-pointer items-center rounded-md border border-line-strong px-3 text-[14px] font-semibold hover:bg-sunken"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => go(stepIndex + 1)}
              className="tap inline-flex h-9 cursor-pointer items-center rounded-md bg-accent px-3.5 text-[14px] font-semibold text-accent-ink hover:opacity-90"
            >
              {last ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
