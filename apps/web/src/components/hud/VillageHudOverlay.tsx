import { useEffect, useState, useSyncExternalStore } from "react";

import { NavigationHelp, VillageToolbar } from "@/components/navigation/VillageToolbar";
import { VillageTextAlternative } from "@/components/scene/VillageTextAlternative";
import { useVillageStore } from "@/store/village-store";

import { ActivityFeed } from "./ActivityFeed";
import { Inspector } from "./Inspector";
import { SceneControls } from "./SceneControls";

import type { ReactNode } from "react";

const HELP_SEEN_KEY = "br-village-help-seen";
const DESKTOP = "(min-width: 768px)";

function subscribeDesktop(cb: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** One inspector instance at a time (ids inside it must stay unique). */
function useIsDesktop() {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP).matches,
    () => true,
  );
}

/**
 * The 3D workspace: toolbar on top, the scene, and the inspector docked to
 * the right on desktop so it never covers the village. On phones the
 * inspector is a bottom sheet over the scene that starts collapsed.
 */
export function VillageWorkspace({ scene }: { scene: ReactNode }) {
  const returnToOverview = useVillageStore((s) => s.returnToOverview);
  const setHudOpen = useVillageStore((s) => s.setHudOpen);
  const focusEntity = useVillageStore((s) => s.focusEntity);
  const [helpOpen, setHelpOpen] = useState(false);
  const desktop = useIsDesktop();

  // Escape returns to the village overview from any selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (helpOpen) setHelpOpen(false);
      else returnToOverview();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [returnToOverview, helpOpen]);

  // Phones: the village comes first, the inspector starts as a compact bar.
  // First visit: show how to move around once.
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setHudOpen(false);
    try {
      if (!localStorage.getItem(HELP_SEEN_KEY)) {
        setHelpOpen(true);
        localStorage.setItem(HELP_SEEN_KEY, "1");
      }
    } catch {
      // Storage unavailable: skip the first-visit hint.
    }
  }, [setHudOpen]);

  // Arriving from the map or a list with something selected: frame it.
  useEffect(() => {
    const selected = useVillageStore.getState().selectedEntity;
    if (selected) focusEntity(selected);
  }, [focusEntity]);

  return (
    <div className="scene flex h-full flex-col bg-[#0c1729] text-slate-100">
      <VillageToolbar helpOpen={helpOpen} onToggleHelp={() => setHelpOpen((v) => !v)} />
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {scene}
          <VillageTextAlternative />
          <div className="pointer-events-none absolute inset-0 z-30">
            {helpOpen && (
              <div className="absolute right-3 top-3">
                <NavigationHelp onClose={() => setHelpOpen(false)} />
              </div>
            )}
            <div className="absolute bottom-3 left-3 right-3 flex flex-col items-start gap-2 max-md:bottom-[4.25rem]">
              <div className="hidden lg:block">
                <ActivityFeed />
              </div>
              <SceneControls />
            </div>
            {/* Phone: inspector as a bottom sheet over the scene. */}
            {!desktop && (
              <div className="absolute inset-x-3 bottom-3 flex max-h-[55%] flex-col justify-end">
                <Inspector />
              </div>
            )}
          </div>
        </div>
        {/* Desktop: inspector docked beside the scene. */}
        {desktop && (
          <div className="flex w-[340px] shrink-0 flex-col border-l border-white/[0.08] bg-[#0b1424] lg:w-[360px]">
            <Inspector docked />
          </div>
        )}
      </div>
    </div>
  );
}
