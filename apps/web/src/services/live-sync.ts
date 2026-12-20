import { useEffect } from "react";

import { apiFetch, ApiError, currentAccessToken } from "@/lib/api-session";
import { AUTH_ENABLED } from "@/lib/auth-mode";
import { restoreSessionOnce, useAuthUser } from "@/lib/auth-session";
import { readLiveWorld } from "@/lib/live-api";
import { buildSnapshot, type PlotMemory } from "@/lib/live-entities";
import { connectRealtime, type RealtimeConfig, type RealtimeState } from "@/services/realtime";
import { useVillageStore } from "@/store/village-store";

import type { AuthUser } from "@/lib/auth-adapter";

/** How often everything is re-read while the tab is visible, with or without push updates. */
const POLL_MS = 60_000;
/** Push events arrive in bursts (one write touches several records): re-read once per burst. */
const EVENT_DEBOUNCE_MS = 400;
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
 * confirmed write, and every minute while the tab is visible. Signed out (or
 * with sign-in off) the app stays on the labelled sample dataset.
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
      store.leaveLiveMode();
      return;
    }
    store.enterLiveMode();
    let cancelled = false;
    let timer: number | undefined;
    let running: Promise<void> | null = null;
    let again = false;
    let disconnect: (() => void) | null = null;

    const read = async () => {
      window.clearTimeout(timer);
      try {
        const snapshot = await readLiveEntities(user, loadMemory());
        if (cancelled) return;
        saveMemory(snapshot.memory);
        useVillageStore.getState().applyLiveSnapshot(snapshot);
      } catch (err) {
        if (cancelled) return;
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
      if (!cancelled && document.visibilityState === "visible") timer = window.setTimeout(() => trigger(), POLL_MS);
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
          onState: setRealtime,
          onEvent: () => {
            window.clearTimeout(debounce);
            debounce = window.setTimeout(trigger, EVENT_DEBOUNCE_MS);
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
