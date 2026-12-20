import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Boxes,
  Compass,
  FlaskConical,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map as MapIcon,
  Menu,
  Moon,
  Mountain,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  UserPlus,
  X,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

import { AccountMenu } from "@/components/auth/AccountMenu";
import { BrandIcon, BrandWordmark } from "@/components/brand/BrandIcon";
import { PanelEdgeToggle } from "@/components/layout/WorkspacePanel";
import { HelpMenu } from "@/components/tour/HelpMenu";
import { useTourStore } from "@/components/tour/tour-store";
import { signOutSession } from "@/lib/api-session";
import { pageAllowed, ROLE_LABEL, useAuthUser } from "@/lib/auth-session";
import { usePanelOpen } from "@/lib/panel-state";
import { normalizePath } from "@/lib/site";
import { setTheme, useTheme } from "@/lib/theme";
import { tourForPath } from "@/lib/tours";
import { useDataSource } from "@/lib/use-data-source";
import { cn } from "@/lib/utils";
import { rememberDashboardPath, saveViewPreference } from "@/lib/view-preference";
import { useVillageStore } from "@/store/village-store";

/** The dashboard workspaces. The 3D village is a separate full-screen experience. */
export const NAV_ITEMS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/map", label: "Live Map", icon: MapIcon },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/shelters", label: "Shelters & Demand", icon: Home },
  { href: "/volunteer", label: "Volunteers & Dispatch", icon: Truck },
  { href: "/concurrency", label: "Concurrency Lab", icon: FlaskConical },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/admin", label: "Administration", icon: ShieldCheck },
] as const;

/** Pages that take the whole screen, with no sidebar or top bar. */
const FULL_SCREEN = new Set(["/village", "/login"]);
/** Pages inside the shell that manage their own height and scrolling. */
const FULL_BLEED = new Set(["/map"]);

function ThemeToggle({ className, withLabel = false }: { className?: string; withLabel?: boolean }) {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const label = next === "dark" ? "Switch to the Obsidian dark theme" : "Switch to the Frosted light theme";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      className={cn(
        "tap inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md text-ink-2 hover:bg-sunken hover:text-ink",
        withLabel ? "px-2.5 text-[14px] font-medium" : "w-9",
        className,
      )}
      aria-label={withLabel ? undefined : label}
      title={label}
    >
      {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
      {withLabel && (next === "dark" ? "Obsidian (dark)" : "Frosted (light)")}
    </button>
  );
}

/** The switch into the full-screen village. Prominent on purpose. */
function OpenVillageButton({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/village"
      data-tour="open-3d"
      className={cn(
        "tap inline-flex h-9 shrink-0 items-center gap-2 rounded-md bg-accent font-medium text-accent-ink transition-opacity hover:opacity-90",
        compact ? "px-3 text-[14px]" : "px-3.5 text-[14px]",
      )}
    >
      <Mountain className="size-4" aria-hidden />
      {compact ? (
        <>
          <span aria-hidden>3D</span>
          <span className="sr-only">Open 3D Village</span>
        </>
      ) : (
        "Open 3D Village"
      )}
    </Link>
  );
}

function OpenNoticeCount({ rail = false }: { rail?: boolean }) {
  const open = useVillageStore((s) => s.notices.filter((n) => !n.acknowledged).length);
  if (open === 0) return null;
  if (rail)
    return (
      <span className="absolute right-1.5 top-1 size-2 rounded-full bg-hold">
        <span className="sr-only">{open} unread notices</span>
      </span>
    );
  return (
    <span className="num ml-auto rounded bg-hold-soft px-1.5 text-[12px] font-semibold text-hold">
      {open}
      <span className="sr-only"> unread notices</span>
    </span>
  );
}

function NavLinks({
  pathname,
  onNavigate,
  rail = false,
}: {
  pathname: string;
  onNavigate?: () => void;
  /** Icon-only rail: the label stays as the accessible name and the tooltip. */
  rail?: boolean;
}) {
  const user = useAuthUser();
  return (
    <ul className="space-y-0.5">
      {NAV_ITEMS.filter(({ href }) => pageAllowed(user, href)).map(({ href, label, icon: Icon }) => {
        const active = pathname === href;
        return (
          <li key={href}>
            <Link
              to={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              title={rail ? label : undefined}
              className={cn(
                "tap relative flex items-center gap-2.5 rounded-md py-2 text-[14px] font-medium transition-colors",
                rail ? "justify-center px-0" : "px-2.5",
                active
                  ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--line)]"
                  : "text-ink-2 hover:bg-sunken hover:text-ink",
              )}
            >
              <Icon className={cn("size-4 shrink-0", active ? "text-accent" : "text-ink-3")} aria-hidden />
              <span className={rail ? "sr-only" : "truncate"}>{label}</span>
              {href === "/volunteer" && <OpenNoticeCount rail={rail} />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DataSourceNote({ className }: { className?: string }) {
  const DATA_SOURCE = useDataSource();
  return (
    <p className={cn("text-[13px] leading-snug text-ink-3", className)}>
      <span className="mb-0.5 flex items-center gap-1.5 font-medium text-ink-2">
        <span className={cn("size-1.5 rounded-full", DATA_SOURCE.stale ? "bg-amber-400" : "bg-ink-3")} aria-hidden />
        {DATA_SOURCE.label}
      </span>
      {DATA_SOURCE.detail}
    </p>
  );
}

function DataSourcePill() {
  const DATA_SOURCE = useDataSource();
  return (
    <span
      data-tour="data-source"
      className="inline-flex items-center gap-2 rounded-md border border-line px-2.5 py-1 text-[13px] text-ink-2"
      title={DATA_SOURCE.detail}
    >
      <span className={cn("size-1.5 rounded-full", DATA_SOURCE.stale ? "bg-amber-400" : "bg-ink-3")} aria-hidden />
      {DATA_SOURCE.short}
    </span>
  );
}

/** Mobile navigation drawer: modal, focus kept inside, Esc or the scrim closes it. */
function MobileDrawer({ pathname, onClose }: { pathname: string; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const start = useTourStore((s) => s.start);
  const pageTour = tourForPath(pathname);
  const user = useAuthUser();

  useEffect(() => {
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>("button, a")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const focusable = [...panel.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const tourButton =
    "tap flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] font-medium text-ink-2 hover:bg-sunken hover:text-ink";

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="animate-fade-in absolute inset-0 bg-[rgb(8_14_28/0.42)]" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        id="mobile-nav"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        className="animate-panel-in absolute inset-y-0 left-0 flex w-[min(320px,86vw)] flex-col overflow-y-auto border-r border-line bg-rail px-3 pb-5 pt-3 shadow-[var(--shadow-pop)]"
      >
        <div className="mb-4 flex items-center justify-between px-1">
          <Link to="/" onClick={onClose} className="flex items-center gap-2 text-ink">
            <BrandIcon className="size-7" />
            <BrandWordmark className="text-[16px]" />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="tap inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-sunken"
          >
            <X className="size-5" />
          </button>
        </div>
        <nav aria-label="Primary">
          <NavLinks pathname={pathname} onNavigate={onClose} />
        </nav>
        <div className="mt-4 space-y-0.5 border-t border-line pt-3">
          <p className="eyebrow px-2.5 pb-1">Account</p>
          {user ? (
            <>
              <p className="px-2.5 py-1 text-[14px] text-ink">
                <span className="block truncate font-medium">{user.email}</span>
                <span className="text-[13px] text-ink-3">{ROLE_LABEL[user.role]}</span>
              </p>
              <button
                type="button"
                className={tourButton}
                onClick={() => {
                  onClose();
                  void signOutSession();
                }}
              >
                <LogOut className="size-4 shrink-0 text-ink-3" aria-hidden />
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" search={{ next: pathname }} onClick={onClose} className={tourButton}>
                <LogIn className="size-4 shrink-0 text-ink-3" aria-hidden />
                Sign in
              </Link>
              <Link to="/login" search={{ screen: "create" }} onClick={onClose} className={tourButton}>
                <UserPlus className="size-4 shrink-0 text-ink-3" aria-hidden />
                Create an account
              </Link>
            </>
          )}
        </div>
        <div className="mt-4 space-y-0.5 border-t border-line pt-3">
          <p className="eyebrow px-2.5 pb-1">Help</p>
          {pageTour && (
            <button
              type="button"
              className={tourButton}
              onClick={() => {
                onClose();
                start(pageTour);
              }}
            >
              <Compass className="size-4 shrink-0 text-ink-3" aria-hidden />
              Take a guided tour of this page
            </button>
          )}
          <button
            type="button"
            className={tourButton}
            onClick={() => {
              onClose();
              start("welcome");
            }}
          >
            <Sparkles className="size-4 shrink-0 text-ink-3" aria-hidden />
            Welcome tour
          </button>
          <ThemeToggle withLabel className="w-full justify-start" />
        </div>
        <DataSourceNote className="mt-auto px-2.5 pt-5" />
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const DATA_SOURCE = useDataSource();
  // Hosting serves "/map/" as well as "/map": compare without the trailing slash.
  const pathname = normalizePath(useRouterState({ select: (s) => s.location.pathname }));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = usePanelOpen("app-sidebar", true);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const fullScreen = FULL_SCREEN.has(pathname);
  const fullBleed = FULL_BLEED.has(pathname);

  // Remember which experience was used last, and the dashboard page to return to.
  useEffect(() => {
    if (pathname === "/login" || pathname === "/not-found") return;
    saveViewPreference(pathname === "/village" ? "village" : "dashboard");
    if (pathname !== "/village") rememberDashboardPath(pathname);
  }, [pathname]);

  useEffect(() => setMobileMenuOpen(false), [pathname]);

  const closeMenu = React.useCallback(() => {
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus();
  }, [setMobileMenuOpen]);

  if (fullScreen) {
    return (
      <main id="main" tabIndex={-1} className="h-dvh w-full outline-none">
        {children}
      </main>
    );
  }

  return (
    <div
      className={cn(
        "min-h-dvh w-full text-ink lg:grid lg:transition-[grid-template-columns] lg:duration-200 motion-reduce:transition-none",
        sidebarOpen ? "lg:grid-cols-[240px_minmax(0,1fr)]" : "lg:grid-cols-[68px_minmax(0,1fr)]",
      )}
    >
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm font-medium text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      {/* Desktop sidebar: fixed to the viewport, scrolls on its own if it ever overflows. */}
      <aside
        data-app-chrome
        data-panel="app-sidebar"
        data-state={sidebarOpen ? "open" : "closed"}
        className={cn(
          "sticky top-0 z-30 hidden h-dvh flex-col border-r border-line bg-rail pb-4 pt-4 lg:flex",
          sidebarOpen ? "px-3" : "px-2.5",
        )}
      >
        <Link
          to="/"
          className={cn("mb-6 flex items-center gap-2.5 text-ink", sidebarOpen ? "px-1.5" : "justify-center")}
          aria-label={sidebarOpen ? undefined : "Blanket Run dashboard"}
        >
          <BrandIcon className="size-8 shrink-0" />
          {sidebarOpen && <BrandWordmark className="text-[16px]" />}
        </Link>
        <nav id="app-sidebar-nav" aria-label="Primary" data-tour="nav" className="-mx-1 flex-1 overflow-y-auto px-1">
          <NavLinks pathname={pathname} rail={!sidebarOpen} />
        </nav>
        <div className="border-t border-line pt-3">
          {sidebarOpen ? (
            <DataSourceNote className="px-1.5" />
          ) : (
            <span
              className={cn("mx-auto block size-2 rounded-full", DATA_SOURCE.stale ? "bg-amber-400" : "bg-ink-3")}
              title={`${DATA_SOURCE.label}. ${DATA_SOURCE.detail}`}
            >
              <span className="sr-only">{DATA_SOURCE.label}</span>
            </span>
          )}
        </div>
        <PanelEdgeToggle
          side="left"
          open={sidebarOpen}
          label="sidebar"
          expandVerb="Expand"
          tone="page"
          controls="app-sidebar-nav"
          closedTab={false}
          tour="sidebar-toggle"
          onToggle={() => setSidebarOpen(!sidebarOpen)}
        />
      </aside>

      <div className="flex min-w-0 flex-col">
        {/* Desktop top bar */}
        <header
          data-app-chrome
          className="sticky top-0 z-40 hidden h-14 items-center gap-3 border-b border-line bg-canvas/85 px-6 backdrop-blur-md lg:flex"
        >
          <DataSourcePill />
          <div className="ml-auto flex items-center gap-1.5">
            <HelpMenu />
            <ThemeToggle />
            <AccountMenu returnTo={pathname} />
            <span className="mx-1 h-5 w-px bg-line" aria-hidden />
            <OpenVillageButton />
          </div>
        </header>

        {/* Phone and tablet top bar */}
        <header data-app-chrome className="sticky top-0 z-40 border-b border-line bg-rail/95 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center justify-between gap-2 px-3">
            <Link to="/" className="flex min-w-0 items-center gap-2 text-ink">
              <BrandIcon className="size-7" />
              <BrandWordmark className="text-[16px]" />
            </Link>
            <div className="flex items-center gap-1.5">
              <OpenVillageButton compact />
              <button
                ref={menuButtonRef}
                type="button"
                data-tour="nav"
                className="tap inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-sunken"
                aria-label="Open navigation"
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-nav"
                onClick={() => setMobileMenuOpen(true)}
              >
                <Menu className="size-5" />
              </button>
            </div>
          </div>
          {/* Phones have no top-bar pill: say when the data is illustrative or out of date. */}
          {DATA_SOURCE.kind === "sample" ? (
            <p className="flex items-center gap-1.5 border-t border-line px-3 py-1.5 text-[12px] text-ink-3">
              <span className="size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
              {DATA_SOURCE.label}: illustrative data, not real operations.
              <Link to="/login" search={{ next: pathname }} className="ml-auto font-medium text-ink-2 underline">
                Sign in
              </Link>
            </p>
          ) : (
            DATA_SOURCE.stale && (
              <p
                role="status"
                className="flex items-start gap-1.5 border-t border-line px-3 py-1.5 text-[12px] text-ink-3"
              >
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden />
                <span>
                  <span className="font-medium text-ink-2">{DATA_SOURCE.short}.</span> {DATA_SOURCE.detail}
                </span>
              </p>
            )
          )}
        </header>
        {mobileMenuOpen && <MobileDrawer pathname={pathname} onClose={closeMenu} />}

        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "min-w-0 outline-none",
            fullBleed
              ? "md:h-[calc(100dvh-3.5rem)]"
              : "mx-auto w-full max-w-[1320px] px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-7",
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
