import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Boxes,
  FlaskConical,
  Home,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  Moon,
  Mountain,
  Sun,
  Truck,
  X,
} from "lucide-react";
import React, { useEffect, useState } from "react";

import { BrandIcon, BrandWordmark } from "@/components/brand/BrandIcon";
import { DATA_SOURCE } from "@/data/data-source";
import { normalizePath } from "@/lib/site";
import { setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/map", label: "Live Map", icon: MapIcon },
  { href: "/village", label: "Village 3D", icon: Mountain },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/shelters", label: "Shelters & Demand", icon: Home },
  { href: "/volunteer", label: "Volunteers & Dispatch", icon: Truck },
  { href: "/concurrency", label: "Concurrency Lab", icon: FlaskConical },
  { href: "/activity", label: "Activity", icon: Activity },
] as const;

/** Full-bleed workspaces manage their own layout and scrolling. */
const FULL_BLEED = new Set(["/village", "/map"]);

function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      className={cn(
        "tap inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink",
        className,
      )}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

function OpenNoticeCount() {
  const open = useVillageStore((s) => s.notices.filter((n) => !n.acknowledged).length);
  if (open === 0) return null;
  return (
    <span className="num ml-auto rounded bg-hold-soft px-1.5 text-[11px] font-bold text-hold">
      {open}
      <span className="sr-only"> unread notices</span>
    </span>
  );
}

function NavLinks({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <ul className="space-y-0.5">
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = pathname === href;
        return (
          <li key={href}>
            <Link
              to={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "tap flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-semibold transition-colors",
                active
                  ? "bg-surface text-ink shadow-[0_0_0_1px_var(--line)]"
                  : "text-ink-2 hover:bg-sunken hover:text-ink",
              )}
            >
              <Icon className={cn("size-4 shrink-0", active ? "text-route" : "text-ink-3")} aria-hidden />
              <span className="truncate">{label}</span>
              {href === "/volunteer" && <OpenNoticeCount />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DataSourceNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-[11px] leading-snug text-ink-3", className)}>
      <span className="mb-0.5 flex items-center gap-1.5 font-semibold text-ink-2">
        <span className="size-1.5 rounded-full bg-hold" aria-hidden />
        {DATA_SOURCE.label}
      </span>
      {DATA_SOURCE.detail}
    </p>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  // Hosting serves "/map/" as well as "/map": compare without the trailing slash.
  const pathname = normalizePath(useRouterState({ select: (s) => s.location.pathname }));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const fullBleed = FULL_BLEED.has(pathname);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-dvh w-full bg-canvas text-ink lg:grid lg:grid-cols-[228px_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm font-semibold text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside
        data-app-chrome
        className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-rail px-3 pb-4 pt-4 lg:flex"
      >
        <Link to="/" className="mb-6 flex items-center gap-2.5 px-1.5 text-ink">
          <BrandIcon className="size-8" />
          <BrandWordmark className="text-[15px]" />
        </Link>
        <nav aria-label="Primary" className="flex-1 overflow-y-auto">
          <NavLinks pathname={pathname} />
        </nav>
        <div className="space-y-3 border-t border-line pt-3">
          <DataSourceNote className="px-1.5" />
          <ThemeToggle />
        </div>
      </aside>

      {/* Mobile and tablet top bar */}
      <header data-app-chrome className="sticky top-0 z-40 border-b border-line bg-rail/95 backdrop-blur lg:hidden">
        <div className="flex h-14 items-center justify-between gap-3 px-3">
          <Link to="/" className="flex items-center gap-2 text-ink">
            <BrandIcon className="size-7" />
            <BrandWordmark className="text-[14px]" />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <button
              type="button"
              className="tap inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-sunken"
              aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav id="mobile-nav" aria-label="Primary" className="animate-fade-in border-t border-line px-2 py-2">
            <NavLinks pathname={pathname} onNavigate={() => setMobileMenuOpen(false)} />
            <DataSourceNote className="px-2.5 pb-1 pt-3" />
          </nav>
        )}
      </header>

      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "min-w-0 outline-none",
          fullBleed
            ? "h-[calc(100dvh-3.5rem)] lg:h-dvh"
            : "mx-auto w-full max-w-[1240px] px-4 pb-16 pt-6 sm:px-6 lg:px-8",
        )}
      >
        {children}
      </main>
    </div>
  );
}
