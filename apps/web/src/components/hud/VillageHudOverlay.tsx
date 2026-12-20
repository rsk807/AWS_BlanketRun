import { useEffect, useState, useSyncExternalStore } from "react";

import { WorkspacePanel } from "@/components/layout/WorkspacePanel";
import { NavigationHelp, VillageToolbar } from "@/components/navigation/VillageToolbar";
import { VillageTextAlternative } from "@/components/scene/VillageTextAlternative";
import { useDataSource } from "@/lib/use-data-source";
import { useVillageStore } from "@/store/village-store";

import { ActivityFeed } from "./ActivityFeed";
import { Inspector } from "./Inspector";
import { SceneControls } from "./SceneControls";

import type { ReactNode } from "react";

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
  const dataSource = useDataSource();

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
  // Movement tips and the guided tour are offered from Help, not forced open.
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setHudOpen(false);
  }, [setHudOpen]);

  // Arriving from the map or a list with something selected: frame it.
  useEffect(() => {
    const selected = useVillageStore.getState().selectedEntity;
    if (selected) focusEntity(selected);
  }, [focusEntity]);

  return (
    <div className="scene flex h-full flex-col bg-[#0c1729] text-slate-100">
      <VillageToolbar onToggleHelp={() => setHelpOpen((v) => !v)} />
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1" data-tour="village-scene">
          {scene}
          <VillageTextAlternative />
          <div className="pointer-events-none absolute inset-0 z-30">
            {/* Phones and tablets: the activity feed that names the data source is hidden. */}
            {dataSource.kind === "sample" && (
              <p
                title={dataSource.detail}
                className="glass absolute left-3 top-3 rounded-md px-2.5 py-1 text-[12px] text-slate-300 lg:hidden"
              >
                {dataSource.label}
              </p>
            )}
            {helpOpen && (
              <div className="absolute right-3 top-3">
                <NavigationHelp onClose={() => setHelpOpen(false)} />
              </div>
            )}
            <div
              data-tour="village-scene-controls"
              className="absolute bottom-3 left-3 right-3 flex flex-col items-start gap-2 max-md:bottom-[4.25rem]"
            >
              <div className="hidden lg:block">
                <ActivityFeed />
              </div>
              <SceneControls />
            </div>
            {/* Phone: inspector as a bottom sheet over the scene. */}
            {!desktop && (
              <div
                data-tour="village-inspector"
                className="absolute inset-x-3 bottom-3 flex max-h-[55%] flex-col justify-end"
              >
                <Inspector />
              </div>
            )}
          </div>
        </div>
        {/* Desktop: inspector docked beside the scene, collapsible so the village can take the full width.
            The canvas only resizes; it is never remounted. */}
        {desktop && (
          <WorkspacePanel
            id="village-inspector"
            side="right"
            label="inspector"
            width={352}
            tone="scene"
            toggleTour="village-panel-toggle"
            className="flex flex-col border-l border-white/[0.08] bg-[#0b1424]"
          >
            <div data-tour="village-inspector" className="flex h-full min-h-0 flex-col">
              <Inspector docked />
            </div>
          </WorkspacePanel>
        )}
      </div>
    </div>
  );
}
