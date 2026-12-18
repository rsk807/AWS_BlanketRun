import { Link } from "@tanstack/react-router";
import React from "react";

import { BrandIcon } from "@/components/brand/BrandIcon";

export function VillageLoadingFallback({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div
      role={error ? "alert" : "status"}
      aria-live="polite"
      className="flex h-full w-full flex-col items-center justify-center bg-[#0c1729] px-6 text-center"
    >
      {error ? (
        <div className="max-w-sm space-y-3">
          <h2 className="font-display text-sm font-semibold text-white">3D view unavailable</h2>
          <p className="text-xs leading-relaxed text-slate-400">
            {error} Inventory, shelters and volunteers are still available as lists.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="cursor-pointer rounded-md bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/[0.12]"
              >
                Try again
              </button>
            )}
            <Link
              to="/operations"
              className="rounded-md px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-white/[0.05]"
            >
              Open operations
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3.5">
          <BrandIcon className="size-11 motion-safe:animate-[brand-breathe_2.4s_ease-in-out_infinite]" />
          <span className="relative block h-px w-28 overflow-hidden bg-white/10">
            <span className="absolute inset-y-0 left-0 w-1/3 bg-sky-300/70 motion-safe:animate-[loading-bar_1.4s_ease-in-out_infinite]" />
          </span>
          <p className="text-[11px] tracking-wide text-slate-400">Preparing the village</p>
        </div>
      )}
    </div>
  );
}
