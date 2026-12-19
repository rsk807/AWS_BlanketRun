import { useEffect } from "react";

import { useVillageStore } from "@/store/village-store";

const SWEEP_INTERVAL_MS = 5_000;

/**
 * Client-only operational loop (sample mode): loads tonight's forecasts and
 * suggestions after hydration, then releases expired holds. A future backend
 * would run the sweeper as a scheduled server-side job instead.
 */
export function OperationsRunner() {
  const status = useVillageStore((s) => s.opsStatus);
  const init = useVillageStore((s) => s.initOperations);
  const sweep = useVillageStore((s) => s.sweepHolds);

  useEffect(() => {
    if (status === "idle") void init();
  }, [status, init]);

  useEffect(() => {
    const t = window.setInterval(sweep, SWEEP_INTERVAL_MS);
    return () => window.clearInterval(t);
  }, [sweep]);

  return null;
}

/**
 * One polite live region for meaningful stock and status changes, so screen
 * reader users hear deliveries, holds released and decisions saved. Empty on
 * the server and during hydration; messages only arrive from client actions.
 */
export function LiveAnnouncer() {
  const announcement = useVillageStore((s) => s.announcement);
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true" role="status">
      {announcement?.text ?? ""}
    </div>
  );
}
