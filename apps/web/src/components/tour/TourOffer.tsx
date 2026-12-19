import { useRouterState } from "@tanstack/react-router";
import { Compass, X } from "lucide-react";
import { useEffect, useState } from "react";

import { normalizePath } from "@/lib/site";
import { TOUR_OFFER_KEY, readTourOutcome, tourForPath } from "@/lib/tours";

import { useTourStore } from "./tour-store";

/**
 * A one-line offer on the first visit. Nothing starts by itself: the person
 * chooses to take the tour or dismisses the offer, which is remembered.
 */
export function TourOffer() {
  const pathname = normalizePath(useRouterState({ select: (s) => s.location.pathname }));
  const active = useTourStore((s) => s.active);
  const start = useTourStore((s) => s.start);
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(TOUR_OFFER_KEY) && !readTourOutcome("welcome")) setShow(true);
    } catch {
      // No storage: don't nag on every page load.
    }
  }, []);

  if (!show || active || pathname === "/login") return null;

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(TOUR_OFFER_KEY, "dismissed");
    } catch {
      // Ignore.
    }
  };
  const village = pathname === "/village";

  return (
    <aside
      aria-label="Guided tour"
      className="animate-panel-in fixed bottom-4 right-4 z-[70] flex w-[min(360px,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-line bg-surface p-3.5 text-ink shadow-[var(--shadow-pop)] max-sm:bottom-3 max-sm:right-3"
    >
      <Compass className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">{village ? "New to the 3D village?" : "New to Blanket Run?"}</p>
        <p className="mt-0.5 text-[13.5px] text-ink-2">
          {village
            ? "A one-minute tour of moving around and inspecting places."
            : "A one-minute tour of what's where. You can replay it from Help."}
        </p>
        <button
          type="button"
          onClick={() => {
            dismiss();
            start(village ? (tourForPath(pathname) ?? "welcome") : "welcome");
          }}
          className="tap mt-2.5 inline-flex h-9 cursor-pointer items-center rounded-md bg-accent px-3.5 text-[14px] font-semibold text-accent-ink hover:opacity-90"
        >
          Take the tour
        </button>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss the tour offer"
        className="tap -m-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
      >
        <X className="size-4" />
      </button>
    </aside>
  );
}
