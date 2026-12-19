import { Pause, Play, RotateCcw, Snowflake } from "lucide-react";

import { stageLabel } from "@/components/scene/lighting-presets";
import { LiveClock } from "@/components/ui/local-time";
import { useLocalHours } from "@/lib/local-clock";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

const buttonBase =
  "tap inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 transition-[background-color,color] duration-150 hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60";

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-white/[0.09]" aria-hidden />;
}

/**
 * Local time and the time of day it sets. Light follows the visitor's clock
 * automatically and snow always falls, so there is nothing to choose here.
 */
function TimeReadout() {
  const hours = useLocalHours();
  return (
    <span className="flex items-center gap-2 px-2" title="Light follows your local time">
      <Snowflake className="size-[15px] shrink-0 text-sky-200/80" aria-hidden />
      <span className="flex flex-col leading-none">
        <LiveClock className="num text-[13.5px] font-bold text-white" />
        <span className="mt-0.5 whitespace-nowrap text-[11px] font-medium text-slate-400">
          {hours === null ? "Local time" : stageLabel(hours)}
        </span>
      </span>
    </span>
  );
}

/**
 * Pausing is kept for everyone: moving content that runs on its own needs a
 * way to stop it. Restarting the demonstration is a development tool only.
 */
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
        className={buttonBase}
      >
        {paused ? <Play className="size-[15px]" /> : <Pause className="size-[15px]" />}
      </button>
      {import.meta.env.DEV && (
        <button
          type="button"
          onClick={reset}
          aria-label="Restart delivery simulation"
          title="Restart delivery simulation (development build)"
          className={buttonBase}
        >
          <RotateCcw className="size-[15px]" />
        </button>
      )}
    </div>
  );
}

export function SceneControls({ className }: { className?: string }) {
  const live = useVillageStore((s) => s.dataMode === "live");
  return (
    <div className={cn("flex max-w-full flex-wrap items-center gap-2", className)}>
      <div data-hud-panel className="glass pointer-events-auto flex items-center rounded-xl p-1">
        <TimeReadout />
        {/* The delivery simulation only runs on sample data. */}
        {!live && (
          <>
            <Divider />
            <SimulationControls />
          </>
        )}
      </div>
    </div>
  );
}
