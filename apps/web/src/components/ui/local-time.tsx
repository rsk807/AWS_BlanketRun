import { formatLocalTime, useClockStore } from "@/lib/local-clock";

import type { ActivityEvent } from "@/types/domain";

/** When an event happened, in the visitor's clock. Null until the client clock starts. */
export function useEventTime(event: Pick<ActivityEvent, "at" | "minutesAgo">): number | null {
  const loadedAt = useClockStore((s) => s.loadedAt);
  if (event.at !== undefined) return event.at;
  if (loadedAt === null) return null;
  return loadedAt - (event.minutesAgo ?? 0) * 60_000;
}

/** Event timestamp in the visitor's local format. Renders a dash on the server. */
export function EventTime({
  event,
  className,
}: {
  event: Pick<ActivityEvent, "at" | "minutesAgo">;
  className?: string;
}) {
  const at = useEventTime(event);
  return (
    <time className={className} dateTime={at ? new Date(at).toISOString() : undefined} suppressHydrationWarning>
      {at ? formatLocalTime(at) : "--:--"}
    </time>
  );
}

/** Live local clock (updates every second from the shared clock). */
export function LiveClock({ seconds = false, className }: { seconds?: boolean; className?: string }) {
  const now = useClockStore((s) => s.now);
  return (
    <time className={className} suppressHydrationWarning>
      {now ? formatLocalTime(now, seconds) : "--:--"}
    </time>
  );
}
