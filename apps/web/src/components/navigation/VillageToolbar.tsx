import {
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Home,
  Layers,
  Map as MapIcon,
  Minus,
  Plus,
  RotateCcw,
  Truck,
  Warehouse,
} from "lucide-react";

import { useEntityOptions } from "@/lib/entities";
import { cn } from "@/lib/utils";
import { useVillageStore, type LayerId } from "@/store/village-store";

import { EntitySearch } from "./EntitySearch";
import { ViewSwitch } from "./ViewSwitch";

import type { CameraPreset } from "@/types/domain";
import type { ComponentType, ReactNode } from "react";

const PRESETS: { id: CameraPreset; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "overview", label: "Overview", icon: MapIcon },
  { id: "centres", label: "Centres", icon: Warehouse },
  { id: "shelters", label: "Shelters", icon: Home },
  { id: "deliveries", label: "Deliveries", icon: Truck },
];

const LAYER_LABELS: Record<LayerId, string> = {
  centres: "Collection centres",
  shelters: "Shelters",
  volunteers: "Volunteers and staff",
  deliveries: "Delivery vans",
  routes: "Selected route",
  weather: "Weather effects",
};

function IconButton({
  label,
  onClick,
  children,
  pressed,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cn(
        "tap inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white",
        pressed && "bg-white/[0.12] text-white",
      )}
    >
      {children}
    </button>
  );
}

function LayersMenu() {
  const layers = useVillageStore((s) => s.layers);
  const toggle = useVillageStore((s) => s.toggleLayer);
  return (
    <details className="relative">
      <summary
        className="tap inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-semibold text-slate-300 hover:bg-white/[0.08] hover:text-white [&::-webkit-details-marker]:hidden"
        aria-label="Map layers"
      >
        <Layers className="size-4" aria-hidden />
        <span className="hidden xl:inline">Layers</span>
      </summary>
      <fieldset className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-md border border-white/10 bg-[#0e1a2e] p-2 text-slate-100 shadow-xl">
        <legend className="sr-only">Show in the 3D village</legend>
        {(Object.keys(LAYER_LABELS) as LayerId[]).map((id) => (
          <label
            key={id}
            className="tap flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[12.5px] hover:bg-white/[0.06]"
          >
            <input
              type="checkbox"
              checked={layers[id]}
              onChange={() => toggle(id)}
              className="size-3.5 accent-sky-400"
            />
            {LAYER_LABELS[id]}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

export function NavigationHelp({ onClose }: { onClose: () => void }) {
  return (
    <div
      data-hud-panel
      role="dialog"
      aria-label="How to move around the village"
      className="glass pointer-events-auto max-w-[300px] rounded-xl p-3.5 text-[12px] leading-relaxed text-slate-200"
    >
      <p className="mb-1.5 font-semibold text-white">Moving around</p>
      <ul className="list-disc space-y-0.5 pl-4 text-slate-300">
        <li>Drag to orbit. Right-drag or two fingers to pan.</li>
        <li>Scroll, pinch or use + and − to zoom.</li>
        <li>Click a building, van or person to inspect it.</li>
        <li>Search, or step through locations with the arrows.</li>
        <li>Esc returns to the overview.</li>
      </ul>
      <button
        type="button"
        onClick={onClose}
        className="tap mt-2 cursor-pointer text-[12px] font-semibold text-sky-300 hover:text-sky-200"
      >
        Got it
      </button>
    </div>
  );
}

export function VillageToolbar({ helpOpen, onToggleHelp }: { helpOpen: boolean; onToggleHelp: () => void }) {
  const options = useEntityOptions();
  const cameraPreset = useVillageStore((s) => s.cameraPreset);
  const setCameraPreset = useVillageStore((s) => s.setCameraPreset);
  const focusEntity = useVillageStore((s) => s.focusEntity);
  const focusAdjacent = useVillageStore((s) => s.focusAdjacent);
  const zoom = useVillageStore((s) => s.zoomCamera);
  const reset = useVillageStore((s) => s.returnToOverview);

  return (
    <div
      role="toolbar"
      aria-label="Village navigation"
      className="scene relative z-40 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-white/[0.08] bg-[#0b1424] px-3 py-2"
    >
      <ViewSwitch current="village" tone="scene" />
      <EntitySearch
        tone="scene"
        options={options}
        onSelect={(o) => focusEntity({ kind: o.kind, id: o.id })}
        className="order-last w-full sm:order-none sm:w-64"
      />
      <div role="group" aria-label="Camera view" className="flex items-center gap-0.5">
        {PRESETS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={cameraPreset === id}
            onClick={() => setCameraPreset(id)}
            title={`Camera: ${label}`}
            className={cn(
              "tap inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[12.5px] font-semibold transition-colors",
              cameraPreset === id
                ? "bg-white/[0.12] text-white"
                : "text-slate-300 hover:bg-white/[0.08] hover:text-white",
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            <span className="sr-only md:not-sr-only">{label}</span>
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-0.5">
        <IconButton label="Previous location" onClick={() => focusAdjacent(-1)}>
          <ChevronLeft className="size-4" />
        </IconButton>
        <IconButton label="Next location" onClick={() => focusAdjacent(1)}>
          <ChevronRight className="size-4" />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-white/10" aria-hidden />
        <IconButton label="Zoom in" onClick={() => zoom(0.72)}>
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="Zoom out" onClick={() => zoom(1.38)}>
          <Minus className="size-4" />
        </IconButton>
        <IconButton label="Reset camera to overview" onClick={reset}>
          <RotateCcw className="size-4" />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-white/10" aria-hidden />
        <LayersMenu />
        <IconButton label="Navigation help" onClick={onToggleHelp} pressed={helpOpen}>
          <CircleHelp className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
