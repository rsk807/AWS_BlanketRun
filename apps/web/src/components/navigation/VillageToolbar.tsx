import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Gauge,
  Hand,
  ChevronLeft,
  ChevronRight,
  Home,
  Layers,
  Map as MapIcon,
  Minus,
  Plus,
  RotateCcw,
  Truck,
  Warehouse,
} from "lucide-react";

import { AccountMenu } from "@/components/auth/AccountMenu";
import { HelpMenu } from "@/components/tour/HelpMenu";
import { useEntityOptions } from "@/lib/entities";
import { QUALITY_SETTINGS, setQualitySetting, useQualitySetting, type QualitySetting } from "@/lib/graphics-quality";
import { cn } from "@/lib/utils";
import { lastDashboardPath, saveViewPreference } from "@/lib/view-preference";
import { useVillageStore, type LayerId } from "@/store/village-store";

import { EntitySearch } from "./EntitySearch";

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

const QUALITY_LABELS: Record<QualitySetting, { label: string; detail: string }> = {
  auto: { label: "Auto", detail: "Picks a level for this device and steps down if it struggles" },
  low: { label: "Low", detail: "No shadows, light snow, lower resolution. Every place stays visible" },
  balanced: { label: "Balanced", detail: "Soft shadows at moderate resolution" },
  high: { label: "High", detail: "Sharpest shadows and full snow, for capable devices" },
};

function QualityMenu() {
  const setting = useQualitySetting();
  return (
    <details className="relative" data-tour="village-quality">
      <summary
        className="tap inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md px-2.5 text-[13.5px] font-semibold text-slate-300 hover:bg-white/[0.08] hover:text-white [&::-webkit-details-marker]:hidden"
        aria-label={`Graphics quality: ${QUALITY_LABELS[setting].label}`}
      >
        <Gauge className="size-4" aria-hidden />
        <span className="hidden min-[1700px]:inline">{QUALITY_LABELS[setting].label}</span>
      </summary>
      <fieldset className="absolute right-0 top-[calc(100%+6px)] z-50 w-72 rounded-md border border-white/10 bg-[#0e1a2e] p-2 text-slate-100 shadow-xl">
        <legend className="px-2 pb-1 pt-0.5 text-[12.5px] font-semibold text-slate-300">Graphics quality</legend>
        {QUALITY_SETTINGS.map((id) => (
          <label
            key={id}
            className="tap flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-[13.5px] hover:bg-white/[0.06]"
          >
            <input
              type="radio"
              name="graphics-quality"
              checked={setting === id}
              onChange={() => setQualitySetting(id)}
              className="mt-1 size-3.5 accent-sky-400"
            />
            <span>
              {QUALITY_LABELS[id].label}
              <span className="block text-[12.5px] text-slate-400">{QUALITY_LABELS[id].detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </details>
  );
}

/** Leaves the full-screen village for the dashboard page the person came from. */
function BackToDashboard() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      data-tour="back-to-dashboard"
      onClick={() => {
        saveViewPreference("dashboard");
        void navigate({ to: lastDashboardPath() });
      }}
      className="tap inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-md bg-[#a8d2ee] px-3 text-[14px] font-semibold text-[#0b1424] transition-opacity hover:opacity-90"
    >
      <ArrowLeft className="size-4" aria-hidden />
      <span className="max-sm:hidden">Back to Dashboard</span>
      <span className="sm:hidden">Dashboard</span>
    </button>
  );
}

function LayersMenu() {
  const layers = useVillageStore((s) => s.layers);
  const toggle = useVillageStore((s) => s.toggleLayer);
  return (
    <details className="relative" data-tour="village-layers">
      <summary
        className="tap inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md px-2.5 text-[13.5px] font-semibold text-slate-300 hover:bg-white/[0.08] hover:text-white [&::-webkit-details-marker]:hidden"
        aria-label="Layers"
      >
        <Layers className="size-4" aria-hidden />
        <span className="hidden min-[1700px]:inline">Layers</span>
      </summary>
      <fieldset className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-md border border-white/10 bg-[#0e1a2e] p-2 text-slate-100 shadow-xl">
        <legend className="sr-only">Show in the 3D village</legend>
        {(Object.keys(LAYER_LABELS) as LayerId[]).map((id) => (
          <label
            key={id}
            className="tap flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13.5px] hover:bg-white/[0.06]"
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
      className="glass pointer-events-auto max-w-[300px] rounded-xl p-3.5 text-[13px] leading-relaxed text-slate-200"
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
        className="tap mt-2 cursor-pointer text-[13px] font-semibold text-sky-300 hover:text-sky-200"
      >
        Got it
      </button>
    </div>
  );
}

export function VillageToolbar({ onToggleHelp }: { onToggleHelp: () => void }) {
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
      <BackToDashboard />
      <Link
        to="/map"
        className="tap inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13.5px] font-semibold text-slate-300 hover:bg-white/[0.08] hover:text-white"
      >
        <MapIcon className="size-4" aria-hidden />
        <span className="max-md:sr-only">Geographic map</span>
      </Link>
      {/* Account: beside Dashboard on phones (row one has room), last on wider screens. */}
      <div className="flex items-center max-sm:ml-auto sm:order-last">
        <span className="mx-1 h-5 w-px bg-white/10 max-sm:hidden" aria-hidden />
        <AccountMenu tone="scene" returnTo="/village" />
      </div>
      <div data-tour="village-search" className="order-last w-full sm:order-none sm:w-56">
        <EntitySearch
          tone="scene"
          options={options}
          onSelect={(o) => focusEntity({ kind: o.kind, id: o.id })}
          className="w-full"
        />
      </div>
      <div role="group" aria-label="Camera view" data-tour="village-presets" className="flex items-center gap-0.5">
        {PRESETS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={cameraPreset === id}
            onClick={() => setCameraPreset(id)}
            title={`Camera: ${label}`}
            className={cn(
              "tap inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13.5px] font-semibold transition-colors",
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
      {/* On the narrowest phones this group may wrap (right-aligned) rather than run off the screen. */}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-0.5">
        <IconButton label="Previous location" onClick={() => focusAdjacent(-1)}>
          <ChevronLeft className="size-4" />
        </IconButton>
        <IconButton label="Next location" onClick={() => focusAdjacent(1)}>
          <ChevronRight className="size-4" />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-white/10 max-sm:hidden" aria-hidden />
        <div className="flex items-center gap-0.5" data-tour="village-zoom">
          <IconButton label="Zoom in" onClick={() => zoom(0.72)}>
            <Plus className="size-4" />
          </IconButton>
          <IconButton label="Zoom out" onClick={() => zoom(1.38)}>
            <Minus className="size-4" />
          </IconButton>
          <IconButton label="Reset camera to overview" onClick={reset}>
            <RotateCcw className="size-4" />
          </IconButton>
        </div>
        <span className="mx-1 h-5 w-px bg-white/10 max-sm:hidden" aria-hidden />
        <LayersMenu />
        <QualityMenu />
        <HelpMenu
          tone="scene"
          compactLabel
          extra={
            <button
              type="button"
              onClick={onToggleHelp}
              className="tap flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] text-slate-100 hover:bg-white/[0.07]"
            >
              <Hand className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Movement tips
                <span className="block text-[12.5px] text-slate-400">Orbit, pan, zoom and select, on one card</span>
              </span>
            </button>
          }
        />
      </div>
    </div>
  );
}
