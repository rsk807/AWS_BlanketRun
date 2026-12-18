import { useEffect } from "react";

import { useVillageStore } from "@/store/village-store";

import { ActivityFeed } from "./ActivityFeed";
import { BrandPlate } from "./BrandPlate";
import { Inspector } from "./Inspector";
import { SceneControls } from "./SceneControls";

/**
 * HUD layout over the village canvas (the 56px header floats above it).
 *
 * Desktop: inspector on the right; activity and scene controls stacked in one
 * bottom-left column so wrapping controls can never collide with the feed.
 * Mobile: scene controls along the top; inspector as a bottom sheet that also
 * carries the activity list.
 */
export function VillageHudOverlay() {
  const returnToOverview = useVillageStore((s) => s.returnToOverview);
  const setHudOpen = useVillageStore((s) => s.setHudOpen);

  // Escape returns to the village overview from any selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      returnToOverview();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [returnToOverview]);

  // Phones: the village comes first, the inspector starts as a compact bar.
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setHudOpen(false);
  }, [setHudOpen]);

  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      <div className="absolute inset-x-3 top-[4.25rem] flex flex-col items-start gap-2 md:inset-x-auto md:bottom-4 md:left-4 md:top-auto md:max-w-[calc(100%-22.5rem)] md:justify-end">
        <div className="hidden lg:block">
          <ActivityFeed />
        </div>
        <SceneControls />
      </div>

      <div className="absolute left-4 top-[4.5rem] hidden lg:block">
        <BrandPlate />
      </div>

      <div className="absolute inset-x-3 bottom-3 flex max-h-[50%] flex-col items-stretch justify-end md:inset-x-auto md:bottom-4 md:right-4 md:top-[4.5rem] md:max-h-none md:w-[328px] md:items-end md:justify-start">
        <Inspector />
      </div>
    </div>
  );
}
