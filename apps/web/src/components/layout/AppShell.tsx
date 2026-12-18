import { Link, useRouterState } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import React, { useEffect, useState } from "react";

import { BrandIcon, BrandWordmark } from "@/components/brand/BrandIcon";
import { DATA_SOURCE } from "@/data/data-source";
import { shelterUrgency } from "@/lib/shelter-status";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

const NAV_ITEMS = [
  { href: "/", label: "Village" },
  { href: "/operations", label: "Operations" },
  { href: "/volunteer", label: "Volunteers" },
  { href: "/concurrency", label: "Concurrency" },
] as const;

function Stat({ value, label, tone }: { value: number; label: string; tone?: "critical" }) {
  return (
    <div className="flex flex-col items-end leading-none">
      <span
        className={cn("num text-[13px] font-bold", tone === "critical" && value > 0 ? "text-red-300" : "text-white")}
      >
        {value}
      </span>
      <span className="mt-1 text-[10px] font-medium text-slate-400">{label}</span>
    </div>
  );
}

function HeaderStats() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const simStatus = useVillageStore((s) => s.simStatus);

  const blankets = centres
    .flatMap((c) => c.inventory)
    .filter((item) => item.itemType === "THERMAL_BLANKET")
    .reduce((sum, item) => sum + item.availableQty, 0);
  const vansOut = Object.values(simStatus).filter(
    (s) => s.phase === "outbound" || s.phase === "unloading" || s.phase === "returning",
  ).length;
  const critical = shelters.filter((s) => shelterUrgency(s) === "CRITICAL").length;

  return (
    <div className="hidden items-center gap-5 lg:flex">
      <Stat value={blankets} label="Blankets in stock" />
      <span className="h-6 w-px bg-white/[0.08]" aria-hidden />
      <Stat value={vansOut} label="Vans on the road" />
      <span className="h-6 w-px bg-white/[0.08]" aria-hidden />
      <Stat value={critical} label="Critical shelters" tone="critical" />
    </div>
  );
}

function DataSourceTag() {
  return (
    <span
      title={DATA_SOURCE.detail}
      className="hidden items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-slate-300 sm:flex"
    >
      <span className="size-1.5 rounded-full bg-slate-400" aria-hidden />
      {DATA_SOURCE.label}
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isSceneRoute = pathname === "/";

  // Close the mobile menu on Escape.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  return (
    <div
      className={cn(
        "relative min-h-dvh w-full bg-navy-950 text-slate-100",
        // Dashboard pages get a faint cold glow from above; the village is the backdrop otherwise.
        !isSceneRoute && "winter-backdrop",
      )}
    >
      <header
        data-hud-panel
        className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.08] bg-[rgb(9_17_31/0.58)] shadow-[0_1px_0_rgb(255_255_255/0.03),0_12px_30px_-20px_rgb(2_6_23/0.9)] backdrop-blur-xl backdrop-saturate-150"
      >
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-8">
            <Link to="/" className="flex shrink-0 items-center gap-2.5 text-white">
              <BrandIcon className="size-8" />
              <BrandWordmark className="text-[15px]" />
            </Link>

            <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map(({ href, label }) => {
                const active = pathname === href;
                return (
                  <Link
                    key={href}
                    to={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative rounded-md px-3 py-1.5 text-[13px] font-semibold transition-colors duration-150",
                      active
                        ? "bg-white/[0.08] text-white"
                        : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100",
                    )}
                  >
                    {label}
                    {active && (
                      <span
                        className="absolute inset-x-3 -bottom-[11px] h-[2px] rounded-full bg-amber-400"
                        aria-hidden
                      />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-5">
            {/* Village-wide counts live on the map; each dashboard view shows its own. */}
            {isSceneRoute && <HeaderStats />}
            <DataSourceTag />
            <button
              type="button"
              className="flex size-9 cursor-pointer items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white md:hidden"
              aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
            >
              {mobileMenuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            id="mobile-nav"
            aria-label="Primary"
            className="animate-fade-in border-t border-white/[0.06] px-2 py-2 md:hidden"
          >
            {NAV_ITEMS.map(({ href, label }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  to={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "block rounded-md px-3 py-2.5 text-sm font-semibold transition-colors",
                    active ? "bg-white/[0.08] text-white" : "text-slate-300 hover:bg-white/[0.04]",
                  )}
                >
                  {label}
                </Link>
              );
            })}
            <p className="px-3 pb-1 pt-2 text-[11px] text-slate-400">
              {DATA_SOURCE.label} · {DATA_SOURCE.detail}
            </p>
          </nav>
        )}
      </header>

      <main
        className={cn(
          "w-full",
          // The village runs edge to edge behind the translucent header.
          isSceneRoute ? "h-dvh overflow-hidden" : "mx-auto max-w-6xl px-4 pb-20 pt-24 sm:px-6",
        )}
      >
        {children}
      </main>
    </div>
  );
}
