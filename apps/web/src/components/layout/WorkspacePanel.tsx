import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { usePanelOpen, useMinWidth, type Breakpoint } from "@/lib/panel-state";
import { cn } from "@/lib/utils";

/**
 * A collapsible side panel for a workspace (inspector, filters, details,
 * a secondary column). One pattern across the app:
 *
 * - Desktop: the panel sits beside the main content. A chevron tab on its
 *   boundary collapses it to zero width so the main content (a map, the 3D
 *   scene, a table) takes the space. Collapsed, the tab stays on the edge
 *   with the panel's name, so there is always a visible way back. The
 *   content stays mounted (only hidden and `inert`), so maps, scenes,
 *   scroll positions and selections survive. The choice is saved per panel.
 * - Below the breakpoint: either the content flows inline (`mobile="inline"`,
 *   for pages whose columns already stack) or it becomes a slide-over drawer
 *   (`mobile="drawer"`) opened with `<PanelOpenButton>`.
 */
export interface WorkspacePanelProps {
  /** Stable id: `br-panel:<id>` in localStorage. */
  id: string;
  side: "left" | "right";
  /** Lower-case name used in control labels, e.g. "inspector". */
  label: string;
  /** Desktop width in px. */
  width: number;
  breakpoint?: Breakpoint;
  mobile?: "inline" | "drawer";
  tone?: "page" | "scene";
  defaultOpen?: boolean;
  /** Classes for the content box (borders, background, padding). */
  className?: string;
  /** Classes for the inline (below-breakpoint) rendering. */
  inlineClassName?: string;
  /** Where the edge tab sits: centred (workspaces) or near the top (long page columns). */
  togglePosition?: "center" | "top";
  /** `data-tour` anchor on the edge tab. */
  toggleTour?: string;
  children: ReactNode;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const REVEAL_EVENT = "br-panel-reveal";

/**
 * Opens whichever collapsed panel contains `el` (a tour target, a linked
 * section). Returns true if a panel was asked to open.
 */
export function revealInPanels(el: Element): boolean {
  const panel = el.closest<HTMLElement>('[data-panel][data-state="closed"]');
  if (!panel) return false;
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: panel.dataset.panel }));
  return true;
}

export function WorkspacePanel({
  id,
  side,
  label,
  width,
  breakpoint = "md",
  mobile = "inline",
  tone = "page",
  defaultOpen = true,
  className,
  inlineClassName,
  togglePosition = "center",
  toggleTour,
  children,
}: WorkspacePanelProps) {
  const desktop = useMinWidth(breakpoint);
  const [open, setOpen] = usePanelOpen(id, defaultOpen);
  const contentId = `${useId()}-panel`;

  // Asked to show something inside it (a tour step, a link to a section): open.
  useEffect(() => {
    const onReveal = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpen(true);
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [id, setOpen]);

  // Arriving with #section that lives in this panel while it is collapsed: open it and scroll there.
  // Runs once, a frame after mount, reading the rendered state (hydration may still show the default).
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const frame = requestAnimationFrame(() => {
      if (!location.hash) return;
      const root = document.querySelector<HTMLElement>(`[data-panel="${CSS.escape(id)}"]`);
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (!root || root.dataset.state !== "closed" || !target || !root.contains(target)) return;
      setOpen(true);
      window.setTimeout(() => target.scrollIntoView({ block: "start" }), 220);
    });
    return () => cancelAnimationFrame(frame);
  }, [id, setOpen]);

  if (!desktop) {
    if (mobile === "drawer")
      return (
        <PanelDrawer id={id} side={side} label={label} tone={tone} className={className}>
          {children}
        </PanelDrawer>
      );
    return <div className={inlineClassName}>{children}</div>;
  }

  return (
    <div className="relative flex shrink-0" data-panel={id} data-state={open ? "open" : "closed"}>
      <div
        id={contentId}
        inert={!open}
        aria-hidden={!open || undefined}
        className="h-full min-h-0 overflow-hidden transition-[width] duration-200 ease-out motion-reduce:transition-none"
        // Page columns keep a narrow strip when collapsed, so the tab never covers content.
        style={{ width: open ? width : togglePosition === "top" ? 44 : 0 }}
      >
        <div className={cn("h-full min-h-0", !open && "invisible", className)} style={{ width }}>
          {children}
        </div>
      </div>
      <PanelEdgeToggle
        side={side}
        open={open}
        label={label}
        tone={tone}
        controls={contentId}
        position={togglePosition}
        tour={toggleTour}
        onToggle={() => setOpen(!open)}
      />
    </div>
  );
}

/** The chevron tab on a panel's boundary. Exported for the app sidebar's rail. */
export function PanelEdgeToggle({
  side,
  open,
  label,
  tone,
  controls,
  onToggle,
  closedTab = true,
  expandVerb = "Show",
  position = "center",
  tour,
}: {
  side: "left" | "right";
  open: boolean;
  label: string;
  tone: "page" | "scene";
  controls: string;
  onToggle: () => void;
  /** Collapsed, show the named tab outside the edge (false: keep straddling it, as for a rail). */
  closedTab?: boolean;
  expandVerb?: string;
  /** "top" for long page columns, where the middle could be off screen. */
  position?: "center" | "top";
  tour?: string;
}) {
  const name = open ? `Collapse ${label}` : `${expandVerb} ${label}`;
  const straddle = open || !closedTab;
  // Page columns: the tab lives inside the panel's own gutter or collapsed strip.
  const inGutter = position === "top";
  // Chevron points the way the panel will move.
  const pointsRight = side === "right" ? open : !open;
  const Icon = pointsRight ? ChevronRight : ChevronLeft;
  const scene = tone === "scene";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={name}
      title={name}
      data-panel-toggle
      data-tour={tour}
      className={cn(
        "absolute z-[900] flex cursor-pointer",
        position === "center" ? "top-1/2 -translate-y-1/2" : "top-3",
        "items-center justify-center border shadow-[var(--shadow-pop)] transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2",
        scene
          ? "border-white/15 bg-[#13213a] text-slate-200 hover:bg-[#1a2b48] hover:text-white"
          : "border-line-strong bg-surface text-ink-2 hover:bg-sunken hover:text-ink",
        straddle
          ? // Straddles the boundary (or sits in the gutter for page columns).
            cn(
              "h-11 w-6 rounded-md",
              inGutter ? (side === "right" ? "left-0" : "right-0") : side === "right" ? "-left-3" : "-right-3",
            )
          : inGutter
            ? // Inside the collapsed strip, with the panel's name.
              "left-1/2 -translate-x-1/2 flex-col gap-1.5 rounded-lg px-1.5 py-2.5"
            : // Fully on the main-content side, with the panel's name: the way back.
              cn(
                "flex-col gap-1.5 px-1.5 py-2.5",
                side === "right" ? "right-full rounded-l-lg border-r-0" : "left-full rounded-r-lg border-l-0",
              ),
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {!straddle && (
        <span aria-hidden className="text-[12px] font-semibold tracking-[0.02em] [writing-mode:vertical-rl]">
          {capitalise(label)}
        </span>
      )}
    </button>
  );
}

/** Phone drawer. Opened with <PanelOpenButton>; never persisted, starts closed. */
function PanelDrawer({
  id,
  side,
  label,
  tone,
  className,
  children,
}: {
  id: string;
  side: "left" | "right";
  label: string;
  tone: "page" | "scene";
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = usePanelOpen(`mobile:${id}`, false, false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      returnTo.current?.focus?.();
    };
  }, [open, setOpen]);

  if (!open) return null;
  const scene = tone === "scene";
  return (
    <div className="fixed inset-0 z-[1100]" data-panel-drawer={id}>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={() => setOpen(false)}
        className="absolute inset-0 cursor-default bg-[rgb(8_14_26/0.45)]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={capitalise(label)}
        className={cn(
          "absolute inset-y-0 flex w-[min(88vw,380px)] flex-col shadow-[var(--shadow-pop)]",
          side === "left" ? "left-0" : "right-0",
          scene ? "bg-[#0b1424] text-slate-100" : "bg-surface text-ink",
        )}
      >
        <div
          className={cn(
            "flex h-12 shrink-0 items-center justify-between border-b px-4",
            scene ? "border-white/10" : "border-line",
          )}
        >
          <p className="text-[15px] font-semibold">{capitalise(label)}</p>
          <button
            ref={closeRef}
            type="button"
            onClick={() => setOpen(false)}
            aria-label={`Close ${label}`}
            className={cn(
              "tap inline-flex size-9 cursor-pointer items-center justify-center rounded-md",
              scene ? "text-slate-300 hover:bg-white/10" : "text-ink-2 hover:bg-sunken",
            )}
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto", className)}>{children}</div>
      </div>
    </div>
  );
}

/** Opens a panel's phone drawer. Render it where the page wants the control. */
export function PanelOpenButton({
  panelId,
  children,
  className,
}: {
  panelId: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = usePanelOpen(`mobile:${panelId}`, false, false);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen(true)}
      className={cn(
        "tap inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13.5px] font-semibold text-ink hover:bg-sunken",
        className,
      )}
    >
      {children}
    </button>
  );
}
