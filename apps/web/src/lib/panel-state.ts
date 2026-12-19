import { useCallback, useSyncExternalStore } from "react";

/**
 * Open/closed state for collapsible workspace panels.
 *
 * - Desktop state is saved per panel in localStorage (`br-panel:<id>`), so a
 *   collapsed inspector stays collapsed on the next visit.
 * - Phone drawers (`mobile:<id>`) are kept in memory only: they always start
 *   closed, so a first visit on a phone is never covered by a panel.
 *
 * Server rendering and hydration use the panel's default, then the saved
 * value is applied, so prerendered HTML never mismatches.
 */
export const PANEL_PREFIX = "br-panel:";

const memory = new Map<string, boolean>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith(PANEL_PREFIX)) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function parsePanelValue(raw: string | null, fallback: boolean): boolean {
  if (raw === "open") return true;
  if (raw === "closed") return false;
  return fallback;
}

function read(key: string, fallback: boolean, persist: boolean): boolean {
  if (!persist) return memory.get(key) ?? fallback;
  try {
    return parsePanelValue(localStorage.getItem(PANEL_PREFIX + key), fallback);
  } catch {
    return memory.get(key) ?? fallback;
  }
}

export function setPanelOpen(key: string, open: boolean, persist = true) {
  memory.set(key, open);
  if (persist) {
    try {
      localStorage.setItem(PANEL_PREFIX + key, open ? "open" : "closed");
    } catch {
      // Private mode: the choice lasts for this page only.
    }
  }
  emit();
}

/** `[open, setOpen]` for one panel. `persist: false` for phone drawers. */
export function usePanelOpen(key: string, defaultOpen = true, persist = true) {
  const open = useSyncExternalStore(
    subscribe,
    () => read(key, defaultOpen, persist),
    () => defaultOpen,
  );
  const setOpen = useCallback((next: boolean) => setPanelOpen(key, next, persist), [key, persist]);
  return [open, setOpen] as const;
}

const BREAKPOINTS = { md: 768, lg: 1024, xl: 1280 } as const;
export type Breakpoint = keyof typeof BREAKPOINTS;

/** True at or above the breakpoint. Desktop during server rendering. */
export function useMinWidth(bp: Breakpoint) {
  const query = `(min-width: ${BREAKPOINTS[bp]}px)`;
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}
