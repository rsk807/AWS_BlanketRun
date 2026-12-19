import { Link } from "@tanstack/react-router";
import { Map as MapIcon, Mountain } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Two views of the same operation. The selection lives in the shared store,
 * so switching keeps whatever is selected and brings it into view.
 */
export function ViewSwitch({ current, tone = "page" }: { current: "village" | "map"; tone?: "page" | "scene" }) {
  const scene = tone === "scene";
  const item = (active: boolean) =>
    cn(
      "tap inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12.5px] font-semibold transition-colors",
      active
        ? scene
          ? "bg-white/[0.14] text-white"
          : "bg-surface text-ink shadow-[0_0_0_1px_var(--line)]"
        : scene
          ? "text-slate-300 hover:text-white"
          : "text-ink-2 hover:text-ink",
    );
  return (
    <nav
      aria-label="View"
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-md p-0.5",
        scene ? "bg-white/[0.06]" : "bg-sunken",
      )}
    >
      <Link
        to="/village"
        aria-current={current === "village" ? "page" : undefined}
        className={item(current === "village")}
      >
        <Mountain className="size-3.5" aria-hidden />
        Village 3D
      </Link>
      <Link to="/map" aria-current={current === "map" ? "page" : undefined} className={item(current === "map")}>
        <MapIcon className="size-3.5" aria-hidden />
        Geographic map
      </Link>
    </nav>
  );
}
