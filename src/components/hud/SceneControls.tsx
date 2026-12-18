"use client";

import React from "react";
import { useVillageStore, type SnowIntensity } from "@/store/village-store";
import { cn } from "@/lib/utils";
import type { CameraPreset } from "@/types/domain";

const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "centres", label: "Centres" },
  { id: "shelters", label: "Shelters" },
];

const SNOW_OPTIONS: { id: SnowIntensity; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "subtle", label: "Light" },
  { id: "steady", label: "Heavy" },
];

function Segment<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T | null;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center">
      {/* Group label is visual-only on small screens; aria-label still names it. */}
      <span className="hidden px-2 text-[10px] font-medium uppercase tracking-[0.08em] text-slate-500 sm:inline">
        {label}
      </span>
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={cn(
              "cursor-pointer whitespace-nowrap rounded-md px-2 py-1.5 text-xs transition-colors sm:px-2.5",
              active ? "bg-white/[0.09] font-medium text-white" : "text-slate-400 hover:text-slate-100"
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SceneControls({ className }: { className?: string }) {
  const cameraPreset = useVillageStore((s) => s.cameraPreset);
  const snowIntensity = useVillageStore((s) => s.snowIntensity);
  const setCameraPreset = useVillageStore((s) => s.setCameraPreset);
  const setSnowIntensity = useVillageStore((s) => s.setSnowIntensity);

  return (
    <div
      data-hud-panel
      className={cn(
        "hud-surface pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-lg p-1 [scrollbar-width:none]",
        className
      )}
    >
      <Segment label="View" options={CAMERA_PRESETS} value={cameraPreset} onChange={setCameraPreset} />
      <span className="mx-0.5 h-4 w-px shrink-0 bg-white/10 sm:mx-1" aria-hidden />
      <Segment label="Snow" options={SNOW_OPTIONS} value={snowIntensity} onChange={setSnowIntensity} />
    </div>
  );
}
