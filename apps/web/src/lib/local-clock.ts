import { useEffect } from "react";
import { create } from "zustand";

/**
 * The single time source for the whole app: the visitor's own device clock.
 *
 * One timer, re-aligned to the next whole second on every tick, updates this
 * store. Each tick reads the device clock afresh, so nothing accumulates: a
 * throttled background tab, a sleeping laptop or a clock change is corrected
 * on the next tick, and returning to the tab ticks at once. The
 * clock tower, the HUD clock, lighting and event timestamps all read from it,
 * so they always agree. Nothing is requested from a server.
 *
 * `now` is null during server rendering and until the first client tick, so
 * prerendered HTML never bakes in a build-time clock (no hydration mismatch).
 */
interface ClockState {
  now: number | null;
  /** Wall time when the page loaded, used to place sample events in time. */
  loadedAt: number | null;
}

export const useClockStore = create<ClockState>(() => ({ now: null, loadedAt: null }));

let running = 0;
let timer: number | undefined;

function tick() {
  if (timer !== undefined) window.clearTimeout(timer);
  const now = Date.now();
  useClockStore.setState((s) => ({ now, loadedAt: s.loadedAt ?? now }));
  // Re-align to the next whole second so displayed seconds never drift.
  timer = window.setTimeout(tick, 1000 - (now % 1000) + 5);
}

/** Browsers throttle timers in hidden tabs: catch up the moment the tab is visible again. */
function onVisible() {
  if (document.visibilityState === "visible") tick();
}

/** Starts the shared clock while mounted (safe under StrictMode double-mounts). */
export function useLocalClockDriver() {
  useEffect(() => {
    running++;
    if (running === 1) {
      tick();
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("pageshow", onVisible);
    }
    return () => {
      running--;
      if (running === 0) {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("pageshow", onVisible);
        if (timer !== undefined) window.clearTimeout(timer);
        timer = undefined;
      }
    };
  }, []);
}

/** Local time in fractional hours (e.g. 17.5 = 5:30 pm), minute precision. */
export function useLocalHours(): number | null {
  return useClockStore((s) => {
    if (s.now === null) return null;
    const d = new Date(s.now);
    return d.getHours() + d.getMinutes() / 60;
  });
}

const timeFormat =
  typeof Intl !== "undefined" ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }) : null;
const timeFormatSeconds =
  typeof Intl !== "undefined"
    ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })
    : null;

/**
 * Formats a time in the visitor's own locale, so 12- or 24-hour presentation
 * follows their device settings consistently everywhere.
 */
export function formatLocalTime(ms: number, withSeconds = false) {
  const fmt = withSeconds ? timeFormatSeconds : timeFormat;
  return fmt ? fmt.format(new Date(ms)) : new Date(ms).toTimeString().slice(0, withSeconds ? 8 : 5);
}
