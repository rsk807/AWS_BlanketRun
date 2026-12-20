import { DATA_SOURCE, type DataSourceDescriptor } from "@/data/data-source";
import { formatLocalTime } from "@/lib/local-clock";
import { useVillageStore } from "@/store/village-store";

/**
 * Where the data on screen comes from right now: the labelled sample dataset,
 * or the API (connecting, current, or stale after a failed refresh).
 */
export function useDataSource(): DataSourceDescriptor & { short: string } {
  const mode = useVillageStore((s) => s.dataMode);
  const sync = useVillageStore((s) => s.liveSync);
  if (mode === "sample" || !sync) return { ...DATA_SOURCE, short: `${DATA_SOURCE.label} · not live` };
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
      short: at ? `Live data · last updated ${at}` : "Live data unavailable",
      detail: sync.message ?? "Couldn't refresh from Blanket Run.",
    };
  return {
    kind: "live",
    label: "Live data",
    short: at ? `Live data · updated ${at}` : "Live data",
    detail: "Centres, shelters, stock, reservations and demand from Blanket Run, as your role allows.",
  };
}
