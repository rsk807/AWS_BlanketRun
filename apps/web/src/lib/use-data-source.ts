import { useEffect, useState } from "react";

import { DATA_SOURCE, type DataSourceDescriptor } from "@/data/data-source";
import { formatLocalTime } from "@/lib/local-clock";
import { POLL_LIVE_MS, POLL_MS } from "@/services/live-sync";
import { type LiveSyncState, useVillageStore } from "@/store/village-store";

/** `stale`: some or all of what's on screen may be out of date; the status dot turns amber. */
export type DataSourceStatus = DataSourceDescriptor & { short: string; stale?: boolean };

/**
 * How old a successful read may get before the screen calls it stale: two
 * missed refreshes plus a minute. Reads run every 5 minutes while push
 * updates are live and every minute otherwise (services/live-sync.ts), so a
 * laptop waking from sleep or a stalled tab shows "stale" instead of
 * silently presenting old stock and demand as current.
 */
export function staleAfterMs(realtime: LiveSyncState["realtime"]): number {
  return 2 * (realtime === "live" ? POLL_LIVE_MS : POLL_MS) + 60_000;
}

/**
 * Where the data on screen comes from right now: the labelled sample dataset,
 * or the API (connecting, current, partly or wholly stale). Pure, for tests.
 */
export function describeDataSource(
  mode: string,
  sync: LiveSyncState | null | undefined,
  nowMs: number,
): DataSourceStatus {
  if (mode === "sample" || !sync) return { ...DATA_SOURCE, short: `${DATA_SOURCE.label} · illustrative data` };
  const at = sync.updatedAt ? formatLocalTime(sync.updatedAt) : null;
  if (sync.state === "signed-out")
    return {
      kind: "live",
      label: "Signed out",
      short: "Sign in to see live data",
      detail: "Sign in to see centres, shelters and deliveries. Nothing is shown until you do.",
    };
  if (sync.state === "loading")
    return {
      kind: "live",
      label: "Connecting",
      short: "Connecting to live data",
      detail: "Reading centres and shelters from Blanket Run.",
    };
  if (sync.state === "error")
    return {
      kind: "live",
      label: "Live data · stale",
      stale: true,
      short: at ? `Live data · last updated ${at}` : "Live data unavailable",
      detail: sync.message ?? "Couldn't refresh from Blanket Run.",
    };
  if (sync.updatedAt !== null && nowMs - sync.updatedAt > staleAfterMs(sync.realtime))
    return {
      kind: "live",
      label: "Live data · stale",
      stale: true,
      short: `Live data · last updated ${at}`,
      detail: `Not refreshed since ${at}. Retrying automatically; check your connection if this stays.`,
    };
  if (sync.partial.length > 0)
    return {
      kind: "live",
      label: "Live data · partly stale",
      stale: true,
      short: at ? `Live data · updated ${at} · some sections older` : "Live data · some sections older",
      detail: sync.message ?? `Couldn't refresh ${sync.partial.join(", ")}. Showing the last values.`,
    };
  const pushDown = sync.realtime === "offline" || sync.realtime === "unavailable";
  return {
    kind: "live",
    label: "Live data",
    short: at ? `Live data · updated ${at}` : "Live data",
    detail: pushDown
      ? "Instant updates are paused, so changes appear within a minute instead. Centres, shelters, stock, reservations and demand from Blanket Run, as your role allows."
      : "Centres, shelters, stock, reservations and demand from Blanket Run, as your role allows.",
  };
}

/** Re-renders every 30 s so "stale" appears even when nothing else changes. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function useDataSource(): DataSourceStatus {
  const mode = useVillageStore((s) => s.dataMode);
  const sync = useVillageStore((s) => s.liveSync);
  const now = useNow(30_000);
  return describeDataSource(mode, sync, now);
}
