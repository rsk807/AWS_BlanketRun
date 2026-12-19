import { Clock3, Moon, Pause, Play, RotateCcw, Snowflake, Sun, Sunset } from "lucide-react";

import { dominantState } from "@/components/scene/lighting-presets";
import { LiveClock } from "@/components/ui/local-time";
import { useLocalHours } from "@/lib/local-clock";
import { useTonight } from "@/lib/ops-selectors";
import { cn } from "@/lib/utils";
import { useVillageStore, type LightingMode, type SnowIntensity } from "@/store/village-store";

import type { ComponentType, ReactNode } from "react";

type Icon = ComponentType<{ className?: string }>;

interface Option<T extends string> {
  id: T;
  label: string;
  /** Visible text on phones, where the full label doesn't fit. The full label stays the accessible name. */
  short?: string;
  /** Fuller description for the tooltip and accessible name. */
  hint?: string;
  icon?: Icon;
}

const SNOW_OPTIONS: Option<SnowIntensity>[] = [
  { id: "forecast", label: "Forecast" },
  { id: "off", label: "Off" },
  { id: "subtle", label: "Light (decorative)", short: "Light" },
  { id: "steady", label: "Heavy (decorative)", short: "Heavy" },
];

const LIGHTING_OPTIONS: Option<LightingMode>[] = [
  { id: "auto", label: "Auto: follows your local time", icon: Clock3 },
  { id: "day", label: "Day", icon: Sun },
  { id: "sunset", label: "Sunset", icon: Sunset },
  { id: "night", label: "Night", icon: Moon },
];

const STATE_LABEL = { day: "Day", sunset: "Sunset", dusk: "Dusk", night: "Night" } as const;

const buttonBase =
  "tap inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13.5px] font-semibold transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60";

/** Where an icon option shows its text label (text-only options always do). */
type LabelMode = "always" | "from-sm" | "never";

const LABEL_CLASS: Record<LabelMode, string> = {
  always: "",
  "from-sm": "sr-only sm:not-sr-only",
  never: "sr-only",
};

const WIDTH_CLASS: Record<LabelMode, string> = {
  always: "px-2 sm:px-2.5",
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
      {options.map(({ id, label: optionLabel, short, hint, icon: OptionIcon }) => {
        const active = value === id;
        const mode: LabelMode = OptionIcon ? labels : "always";
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            title={hint ?? optionLabel}
            aria-label={hint ?? (short ? optionLabel : undefined)}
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
            {short ? (
              <>
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{optionLabel}</span>
              </>
            ) : (
              <span className={LABEL_CLASS[mode]}>{optionLabel}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-white/[0.09]" aria-hidden />;
}

/** Local time, and whether lighting follows it automatically or is a manual override. */
function TimeReadout() {
  const mode = useVillageStore((s) => s.lightingMode);
  const hours = useLocalHours();
  const auto = mode === "auto";
  const state = auto ? (hours === null ? null : STATE_LABEL[dominantState(hours)]) : STATE_LABEL[mode];
  return (
    // Gives way on the narrowest phones so the lighting and playback buttons fit.
    <span className="ml-1 hidden flex-col pr-1.5 leading-none min-[400px]:flex" title="Your local time">
      <LiveClock className="num text-[13.5px] font-bold text-white" />
      <span
        className={cn(
          "mt-0.5 whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-[0.08em]",
          auto ? "text-slate-400" : "text-amber-300",
        )}
      >
        {auto ? "Auto" : "Manual"}
        {state ? ` · ${state}` : ""}
      </span>
    </span>
  );
}

function SimulationControls() {
  const paused = useVillageStore((s) => s.simPaused);
  const setPaused = useVillageStore((s) => s.setSimPaused);
  const reset = useVillageStore((s) => s.resetSimulation);

  return (
    <div role="group" aria-label="Delivery simulation" className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => setPaused(!paused)}
        aria-label={paused ? "Resume delivery simulation" : "Pause delivery simulation"}
        title={paused ? "Resume delivery simulation" : "Pause delivery simulation"}
        className={cn(buttonBase, "w-8 text-slate-300 hover:bg-white/[0.05] hover:text-white")}
      >
        {paused ? <Play className="size-[15px]" /> : <Pause className="size-[15px]" />}
      </button>
      <button
        type="button"
        onClick={reset}
        aria-label="Restart delivery simulation"
        title="Restart delivery simulation"
        className={cn(buttonBase, "w-8 text-slate-300 hover:bg-white/[0.05] hover:text-white")}
      >
        <RotateCcw className="size-[15px]" />
      </button>
    </div>
  );
}

export function SceneControls({ className }: { className?: string }) {
  const snowIntensity = useVillageStore((s) => s.snowIntensity);
  const lightingMode = useVillageStore((s) => s.lightingMode);
  const setSnowIntensity = useVillageStore((s) => s.setSnowIntensity);
  const setLightingMode = useVillageStore((s) => s.setLightingMode);
  // Forecast mode shows only snowfall the forecast data reports; say what that is.
  const tonight = useTonight();
  const cm = tonight?.snowfallCm ?? 0;
  const forecastHint = !tonight
    ? "Forecast: no forecast loaded, so no snow is shown"
    : cm > 0
      ? `Forecast: ${cm.toFixed(1)} cm of snow expected tonight`
      : "Forecast: no snowfall in tonight's forecast, so no snow is shown";
  const snowOptions = SNOW_OPTIONS.map((o) => (o.id === "forecast" ? { ...o, hint: forecastHint } : o));

  return (
    <div className={cn("flex max-w-full flex-wrap items-center gap-2", className)}>
      <div data-hud-panel className="glass pointer-events-auto flex items-center rounded-xl p-1">
        <Segment
          label="Snowfall"
          leading={
            <Snowflake className="mx-1.5 hidden size-[15px] shrink-0 text-sky-200/80 min-[380px]:block" aria-hidden />
          }
          options={snowOptions}
          value={snowIntensity}
          onChange={setSnowIntensity}
        />
      </div>
      {/* Separate group so it wraps onto its own row on narrow screens */}
      <div data-hud-panel className="glass pointer-events-auto flex items-center rounded-xl p-1">
        <Segment
          label="Lighting"
          options={LIGHTING_OPTIONS}
          value={lightingMode}
          onChange={setLightingMode}
          labels="never"
        />
        <TimeReadout />
        <Divider />
        <SimulationControls />
      </div>
    </div>
  );
}
