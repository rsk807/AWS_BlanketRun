import { useEffect } from "react";

import { apiFetch, ApiError } from "@/lib/api-session";
import { AUTH_ENABLED } from "@/lib/auth-mode";
import { restoreSessionOnce, useAuthUser } from "@/lib/auth-session";
import { buildSnapshot, type ApiCentre, type ApiShelter, type PlotMemory } from "@/lib/live-entities";
import { useVillageStore } from "@/store/village-store";

/** How often centres and shelters are re-read while the tab is visible. */
const POLL_MS = 60_000;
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

/** One read of the API: centres and shelters, mapped onto village plots. */
export async function readLiveEntities(memory: PlotMemory) {
  const [c, s] = await Promise.all([
    apiFetch<{ centres: ApiCentre[] }>("/v1/centres"),
    apiFetch<{ shelters: ApiShelter[] }>("/v1/shelters"),
  ]);
  return buildSnapshot(c.centres ?? [], s.shelters ?? [], memory);
}

/**
 * Restores the session and, for a signed-in, active user, keeps the village's
 * centres and shelters in step with the API. Signed out (or with sign-in off)
 * the app stays on the labelled sample dataset. Volunteers are not read: the
 * API has no volunteer feed yet (see docs/backend.md, "Village entities").
 */
export function useLiveEntitySync() {
  const user = useAuthUser();
  const active = AUTH_ENABLED && user?.status === "ACTIVE";

  useEffect(() => {
    restoreSessionOnce();
  }, []);

  useEffect(() => {
    const store = useVillageStore.getState();
    if (!active) {
      store.leaveLiveMode();
      return;
    }
    store.enterLiveMode();
    let cancelled = false;
    let timer: number | undefined;

    const read = async () => {
      window.clearTimeout(timer);
      try {
        const snapshot = await readLiveEntities(loadMemory());
        if (cancelled) return;
        saveMemory(snapshot.memory);
        useVillageStore.getState().applyLiveSnapshot(snapshot);
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof ApiError && err.status === 403
            ? "Your account can't read centres and shelters."
            : "Couldn't refresh from Blanket Run. Showing the last update.";
        useVillageStore.getState().setLiveSyncError(message);
      }
      if (!cancelled && document.visibilityState === "visible") timer = window.setTimeout(() => void read(), POLL_MS);
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
      else window.clearTimeout(timer);
    };

    void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active]);
}

/** Mounted once at the root. */
export function LiveEntitySync() {
  useLiveEntitySync();
  return null;
}
