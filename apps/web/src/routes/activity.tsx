import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Panel, SourceNotice, ViewHeader } from "@/components/dashboard/dashboard-ui";
import { ActivityList } from "@/components/hud/ActivityFeed";
import { AuditLog } from "@/components/ops/AuditLog";
import { useAuthUser } from "@/lib/auth-session";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { ActivityEvent } from "@/types/domain";

export const Route = createFileRoute("/activity")({
  head: () => pageHead("/activity", "Activity", "Every dispatch, reservation, delivery and alert in this session."),
  component: ActivityPage,
});

const FILTERS: { id: ActivityEvent["type"] | "ALL"; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "ALERT", label: "Alerts" },
  { id: "RESERVATION", label: "Stock and approvals" },
  { id: "DISPATCH", label: "Dispatches" },
  { id: "DELIVERY", label: "Deliveries" },
];

function ActivityPage() {
  const events = useVillageStore((s) => s.events);
  const live = useVillageStore((s) => s.dataMode === "live");
  const user = useAuthUser();
  const admin = live && user?.role === "PLATFORM_ADMIN";
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("ALL");
  const shown = filter === "ALL" ? events : events.filter((e) => e.type === filter);
  return (
    <div>
      <ViewHeader
        title="Activity"
        purpose="What happened, newest first. Aggregate only: no donor or resident details."
      />
      <SourceNotice>
        {live
          ? "Live activity from Blanket Run: today's audit log for administrators, stock movements at the centres for everyone else."
          : "Activity in this demonstration, generated in your browser. It resets when the scenario restarts."}
      </SourceNotice>
      <Panel
        id="activity"
        tour="activity-filters"
        title={`${shown.length} event${shown.length === 1 ? "" : "s"}`}
        meta={
          <div role="group" aria-label="Filter events" className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "tap h-7 cursor-pointer rounded px-2 text-[13px] font-medium",
                  filter === f.id ? "bg-route-soft text-route" : "text-ink-2 hover:bg-sunken",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        }
      >
        <ActivityList events={shown} />
      </Panel>
      {admin && (
        <div className="mt-5">
          <AuditLog />
        </div>
      )}
    </div>
  );
}
