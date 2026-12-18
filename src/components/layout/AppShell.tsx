import React, { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";
import { DATA_SOURCE } from "@/data/data-source";
import { BrandMark } from "./BrandMark";

const NAV_ITEMS = [
  { href: "/", label: "Village" },
  { href: "/operations", label: "Operations" },
  { href: "/volunteer", label: "Volunteers" },
  { href: "/concurrency", label: "Concurrency" },
] as const;

function HeaderStats() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);

  const totalBlankets = centres.reduce(
    (sum, c) =>
      sum +
      c.inventory
        .filter((item) => item.itemType === "THERMAL_BLANKET")
        .reduce((acc, item) => acc + item.availableQty, 0),
    0
  );
  const activeVans = deliveries.filter((d) => d.status !== "DELIVERED").length;
  const criticalShelters = shelters.filter((s) => s.urgency === "CRITICAL").length;

  return (
    <div className="hidden items-center gap-4 text-xs text-slate-400 lg:flex">
      <div className="flex items-baseline gap-1.5">
        <span className="font-mono font-medium tabular-nums text-slate-100">{totalBlankets}</span>
        <span>blankets in stock</span>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="font-mono font-medium tabular-nums text-slate-100">{activeVans}</span>
        <span>vans out</span>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span
          className={cn(
            "font-mono font-medium tabular-nums",
            criticalShelters > 0 ? "text-red-300" : "text-slate-100"
          )}
        >
          {criticalShelters}
        </span>
        <span>critical</span>
      </div>
    </div>
  );
}

function DataSourceTag() {
  return (
    <span
      title={DATA_SOURCE.detail}
      className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1 text-[11px] text-slate-400 sm:flex"
    >
      <span className="size-1.5 rounded-full bg-slate-500" aria-hidden />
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
    <div className="relative min-h-dvh w-full bg-navy-950 text-slate-100">
      <header className="fixed inset-x-0 top-0 z-40 h-12 border-b border-white/[0.07] bg-[#0a1322]/95 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-5">
          <div className="flex items-center gap-7">
            <Link to="/" className="flex shrink-0 items-center gap-2 text-slate-100 hover:text-white">
              <BrandMark className="size-5" />
              <span className="font-display text-sm font-semibold tracking-tight">Blanket Run</span>
            </Link>

            <nav aria-label="Primary" className="hidden items-center gap-0.5 md:flex">
              {NAV_ITEMS.map(({ href, label }) => {
                const active = pathname === href;
                return (
                  <Link
                    key={href}
                    to={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative px-2.5 py-3.5 text-xs font-medium transition-colors",
                      active ? "text-white" : "text-slate-400 hover:text-slate-200"
                    )}
                  >
                    {label}
                    {active && (
                      <span className="absolute inset-x-2.5 -bottom-px h-px bg-amber-400" aria-hidden />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-4">
            <HeaderStats />
            <DataSourceTag />
            <button
              type="button"
              className="flex size-8 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/[0.06] hover:text-white md:hidden"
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
            className="border-b border-white/[0.07] bg-[#0a1322] px-2 py-2 md:hidden"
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
                    "block rounded-md px-3 py-2.5 text-sm transition-colors",
                    active ? "bg-white/[0.06] text-white" : "text-slate-300 hover:bg-white/[0.04]"
                  )}
                >
                  {label}
                </Link>
              );
            })}
            <p className="px-3 pb-1 pt-2 text-[11px] text-slate-500">
              {DATA_SOURCE.label} · {DATA_SOURCE.detail}
            </p>
          </nav>
        )}
      </header>

      <main
        className={cn(
          "w-full",
          isSceneRoute ? "h-dvh overflow-hidden pt-12" : "mx-auto max-w-6xl px-4 pb-16 pt-20 sm:px-6"
        )}
      >
        {children}
      </main>
    </div>
  );
}
