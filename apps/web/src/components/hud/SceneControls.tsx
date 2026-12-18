import { Home, Map as MapIcon, Moon, Pause, Play, RotateCcw, Snowflake, Sun, Sunset, Warehouse } from "lucide-react";

import { cn } from "@/lib/utils";
import { simTimestamp, useVillageStore, type SnowIntensity, type TimeOfDay } from "@/store/village-store";

import type { CameraPreset } from "@/types/domain";
import type { ComponentType, ReactNode } from "react";

type Icon = ComponentType<{ className?: string }>;

interface Option<T extends string> {
  id: T;
  label: string;
  icon?: Icon;
}

const CAMERA_PRESETS: Option<CameraPreset>[] = [
  { id: "overview", label: "Overview", icon: MapIcon },
  { id: "centres", label: "Centres", icon: Warehouse },
  { id: "shelters", label: "Shelters", icon: Home },
];

const SNOW_OPTIONS: Option<SnowIntensity>[] = [
  { id: "off", label: "Off" },
  { id: "subtle", label: "Light" },
  { id: "steady", label: "Heavy" },
];

const TIME_OPTIONS: Option<TimeOfDay>[] = [
  { id: "day", label: "Day", icon: Sun },
  { id: "dusk", label: "Dusk", icon: Sunset },
  { id: "night", label: "Night", icon: Moon },
];

const buttonBase =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[12.5px] font-semibold transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60";

/** Where an icon option shows its text label (text-only options always do). */
type LabelMode = "always" | "from-sm" | "never";

const LABEL_CLASS: Record<LabelMode, string> = {
  always: "",
  "from-sm": "sr-only sm:not-sr-only",
  never: "sr-only",
};

const WIDTH_CLASS: Record<LabelMode, string> = {
  always: "px-2.5",
  "from-sm": "w-8 sm:w-auto sm:px-2.5",
  never: "w-8",
};

function Segment<T extends string>({
  label,
  leading,
  options,
  value,
  onChange,
  labels = "always",
}: {
  label: string;
  leading?: ReactNode;
  options: Option<T>[];
  value: T | null;
  onChange: (id: T) => void;
  labels?: LabelMode;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-0.5">
      {leading}
      {options.map(({ id, label: optionLabel, icon: OptionIcon }) => {
        const active = value === id;
        const mode: LabelMode = OptionIcon ? labels : "always";
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            title={optionLabel}
            onClick={() => onChange(id)}
            className={cn(
              buttonBase,
              WIDTH_CLASS[mode],
              active
                ? "bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
                : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100",
            )}
          >
            {OptionIcon && <OptionIcon className="size-[15px]" />}
            <span className={LABEL_CLASS[mode]}>{optionLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-white/[0.09]" aria-hidden />;
}

function SimulationControls() {
  const paused = useVillageStore((s) => s.simPaused);
  const clock = useVillageStore((s) => s.simClock);
  const setPaused = useVillageStore((s) => s.setSimPaused);
  const reset = useVillageStore((s) => s.resetSimulation);

  return (
    <div role="group" aria-label="Delivery simulation" className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => setPaused(!paused)}
        aria-label={paused ? "Resume simulation" : "Pause simulation"}
        title={paused ? "Resume simulation" : "Pause simulation"}
        className={cn(buttonBase, "w-8 text-slate-300 hover:bg-white/[0.05] hover:text-white")}
      >
        {paused ? <Play className="size-[15px]" /> : <Pause className="size-[15px]" />}
      </button>
      <button
        type="button"
        onClick={reset}
        aria-label="Restart simulation"
        title="Restart simulation"
        className={cn(buttonBase, "w-8 text-slate-300 hover:bg-white/[0.05] hover:text-white")}
      >
        <RotateCcw className="size-[15px]" />
      </button>
      <span className="ml-1 hidden flex-col pr-1.5 leading-none sm:flex" title="Simulated clock">
        <span className="num text-[12.5px] font-bold text-white">{simTimestamp(clock)}</span>
        <span className="mt-0.5 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
          {paused ? "Paused" : "Simulated"}
        </span>
      </span>
    </div>
  );
}

export function SceneControls({ className }: { className?: string }) {
  const cameraPreset = useVillageStore((s) => s.cameraPreset);
  const snowIntensity = useVillageStore((s) => s.snowIntensity);
  const timeOfDay = useVillageStore((s) => s.timeOfDay);
  const setCameraPreset = useVillageStore((s) => s.setCameraPreset);
  const setSnowIntensity = useVillageStore((s) => s.setSnowIntensity);
  const setTimeOfDay = useVillageStore((s) => s.setTimeOfDay);

  return (
    <div className={cn("flex max-w-full flex-wrap items-center gap-2", className)}>
      <div data-hud-panel className="glass pointer-events-auto flex items-center rounded-xl p-1">
        <Segment
          label="Camera view"
          options={CAMERA_PRESETS}
          value={cameraPreset}
          onChange={setCameraPreset}
          labels="from-sm"
        />
      </div>
      <div data-hud-panel className="glass pointer-events-auto flex items-center rounded-xl p-1">
        <Segment
          label="Snowfall"
          leading={<Snowflake className="mx-1.5 size-[15px] shrink-0 text-sky-200/80" aria-hidden />}
          options={SNOW_OPTIONS}
          value={snowIntensity}
          onChange={setSnowIntensity}
        />
        <Divider />
        <Segment label="Time of day" options={TIME_OPTIONS} value={timeOfDay} onChange={setTimeOfDay} labels="never" />
        <Divider />
        <SimulationControls />
      </div>
    </div>
  );
}
