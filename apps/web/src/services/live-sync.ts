import { useEffect } from "react";

import { apiFetch, ApiError, currentAccessToken, currentUser, sessionUnreachable } from "@/lib/api-session";
import { AUTH_ENABLED } from "@/lib/auth-mode";
import { restoreSessionOnce, useAuthUser, whenSessionSettled } from "@/lib/auth-session";
import { readLiveWorld } from "@/lib/live-api";
import { buildSnapshot, type PlotMemory } from "@/lib/live-entities";
import { connectRealtime, type RealtimeConfig, type RealtimeState } from "@/services/realtime";
import { useVillageStore } from "@/store/village-store";

import type { AuthUser } from "@/lib/auth-adapter";

/** Re-read interval while push updates are connected: they carry the changes, the poll is a safety net. */
export const POLL_LIVE_MS = 5 * 60_000;
/** Re-read interval without push updates (connecting, offline or unavailable). */
export const POLL_MS = 60_000;

/**
 * When to read again: rarely while push updates are live, every minute
 * without them, and backing off (to at most 5 minutes) after failed reads
 * so an outage isn't made worse by every open tab retrying each minute.
 */
export function nextPollDelay(realtime: string | undefined, failures: number): number {
  const base = realtime === "live" ? POLL_LIVE_MS : POLL_MS;
  if (failures <= 0) return base;
  return Math.min(POLL_LIVE_MS, Math.max(base, POLL_MS * 2 ** Math.min(failures, 3)));
}
/** Push events arrive in bursts (one write touches several records): re-read once per burst. */
const EVENT_DEBOUNCE_MS = 400;
/**
 * At most one push-triggered re-read per tab in this window. Every write is
 * pushed to every open tab, and each re-read is about 10 API calls, so
 * without a floor the load grows with writes × open tabs.
 */
export const EVENT_READ_FLOOR_MS = 15_000;

/** Tabs spread their push-triggered re-reads over this much time, so they don't hit the API together. */
export const EVENT_JITTER_MS = 4_000;

/** Delay before a push-triggered re-read: debounce, the per-tab floor, and jitter so tabs don't read in lockstep. */
export function eventReadDelay(nowMs: number, lastReadAt: number, jitter: number): number {
  const floor = Math.max(0, lastReadAt + EVENT_READ_FLOOR_MS - nowMs);
  return Math.max(EVENT_DEBOUNCE_MS, floor) + Math.round(jitter * EVENT_JITTER_MS);
}
/** Plot assignments, so each record keeps its place in the village on this device. Ids only, no personal data. */
const PLOTS_KEY = "br-plots";

function loadMemory(): PlotMemory {
  try {
    const raw = localStorage.getItem(PLOTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as PlotMemory) : {};
  } catch {
    return {};
  }
}

function saveMemory(memory: PlotMemory) {
  try {
    localStorage.setItem(PLOTS_KEY, JSON.stringify(memory));
  } catch {
    // Storage full or blocked: placement stays deterministic from the ids.
  }
}

/** One read of the API: every module, mapped onto the village and the dashboards. */
export async function readLiveEntities(user: AuthUser, memory: PlotMemory) {
  const world = await readLiveWorld(user);
  return { ...buildSnapshot(world.centres, world.shelters, memory), extras: world.extras };
}

let refreshNow: (() => void) | null = null;

/**
 * Re-reads at once (after a confirmed write, or a push event). Returns when
 * the read has finished, so a caller can show the saved result in place.
 */
export function requestLiveRefresh(): Promise<void> {
  return new Promise((resolve) => {
    if (!refreshNow) return resolve();
    pendingResolvers.push(resolve);
    refreshNow();
  });
}
let pendingResolvers: (() => void)[] = [];

function setRealtime(state: RealtimeState | "unavailable") {
  useVillageStore.setState((s) => (s.liveSync ? { liveSync: { ...s.liveSync, realtime: state } } : s));
}

/**
 * Restores the session and, for a signed-in, active user, keeps every module
 * in step with the API: a read on start, on each push event, after each
 * confirmed write, and every minute while the tab is visible. Confirmed
 * signed out (or with sign-in off) it shows the labelled public
 * demonstration. If the session check couldn't reach the auth service, it
 * stays on the live screen with an error instead: a connection problem never
 * swaps live operations for illustrative data.
 */
export function useLiveEntitySync() {
  const user = useAuthUser();
  const active = AUTH_ENABLED && user?.status === "ACTIVE";
  const userKey = active ? `${user.sub}:${user.role}` : null;

  useEffect(() => {
    restoreSessionOnce();
  }, []);

  useEffect(() => {
    const store = useVillageStore.getState();
    if (!active || !user) {
      let gone = false;
      void whenSessionSettled().then(() => {
        if (gone || (AUTH_ENABLED && currentUser()?.status === "ACTIVE")) return;
        if (sessionUnreachable()) {
          useVillageStore
            .getState()
            .setLiveSyncError("Can't reach Blanket Run to check your sign-in. Check your connection and reload.");
          return;
        }
        useVillageStore.getState().leaveLiveMode();
      });
      return () => {
        gone = true;
      };
    }
    store.enterLiveMode();
    let cancelled = false;
    let timer: number | undefined;
    let running: Promise<void> | null = null;
    let again = false;
    let disconnect: (() => void) | null = null;
    let failures = 0;
    let lastReadAt = 0;
    let lastRealtime: string | undefined;

    const read = async () => {
      window.clearTimeout(timer);
      lastReadAt = Date.now();
      try {
        const snapshot = await readLiveEntities(user, loadMemory());
        if (cancelled) return;
        saveMemory(snapshot.memory);
        useVillageStore.getState().applyLiveSnapshot(snapshot);
        failures = 0;
      } catch (err) {
        if (cancelled) return;
        failures += 1;
        // The API refused this account (suspended, signed out elsewhere, access
        // changed): stop listening for live updates too, not just reading.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          disconnect?.();
          disconnect = null;
          setRealtime("unavailable");
        }
        const message =
          err instanceof ApiError && err.status === 403
            ? "Your account can't read centres and shelters."
            : "Couldn't refresh from Blanket Run. Showing the last update.";
        useVillageStore.getState().setLiveSyncError(message);
      }
      if (!cancelled && document.visibilityState === "visible") {
        const realtime = useVillageStore.getState().liveSync?.realtime;
        timer = window.setTimeout(() => trigger(), nextPollDelay(realtime, failures));
      }
    };

    // One read at a time; a request during a read queues exactly one more.
    const trigger = () => {
      if (running) {
        again = true;
        return;
      }
      running = read().finally(() => {
        running = null;
        const done = pendingResolvers;
        pendingResolvers = [];
        if (again) {
          again = false;
          pendingResolvers = done;
          trigger();
        } else for (const r of done) r();
      });
    };
    refreshNow = trigger;

    let debounce: number | undefined;
    void apiFetch<RealtimeConfig>("/v1/config/realtime")
      .then((config) => {
        if (cancelled) return;
        disconnect = connectRealtime({
          config,
          token: currentAccessToken,
          onState: (state) => {
            setRealtime(state);
            // Back online after a gap: read once, since pushes sent while
            // disconnected are lost. Then the slow poll takes over.
            if (state === "live" && lastRealtime !== undefined && lastRealtime !== "live") trigger();
            lastRealtime = state;
          },
          onEvent: () => {
            window.clearTimeout(debounce);
            debounce = window.setTimeout(trigger, eventReadDelay(Date.now(), lastReadAt, Math.random()));
          },
        });
      })
      .catch(() => setRealtime("unavailable"));

    const onVisible = () => {
      if (document.visibilityState === "visible") trigger();
      else window.clearTimeout(timer);
    };

    trigger();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      refreshNow = null;
      window.clearTimeout(timer);
      window.clearTimeout(debounce);
      disconnect?.();
      document.removeEventListener("visibilitychange", onVisible);
    };
    // userKey captures the identity and role; the user object itself changes on every token refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);
}

/** Mounted once at the root. */
export function LiveEntitySync() {
  useLiveEntitySync();
  return null;
}
