import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, Panel } from "@/components/dashboard/dashboard-ui";
import {
  AUDIT_CATEGORIES,
  actorName,
  auditAction,
  auditDayBounds,
  detailLines,
  inCategory,
  targetName,
  type AuditCategory,
  type AuditEntry,
  type AuditNames,
} from "@/lib/admin-format";
import { apiFetch, ApiError } from "@/lib/api-session";
import { allPages } from "@/lib/live-api";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

const PAGE = 50;

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

interface Page {
  events: AuditEntry[];
  nextCursor: string | null;
}

/**
 * The audit log for administrators, one UTC day at a time, newest first.
 * Reads GET /v1/audit/{day} (admin only on the API). Shows names, actions
 * and operational details; the API stores no emails, PINs or tokens here.
 */
export function AuditLog() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  // Fixed for the life of the page; read once, not on every render.
  const [bounds] = useState(() => auditDayBounds(Date.now()));
  const [day, setDay] = useState(bounds.max);
  const [category, setCategory] = useState<AuditCategory>("all");
  const [events, setEvents] = useState<AuditEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [vans, setVans] = useState<Map<string, string>>(new Map());

  // Names for actors and targets. A failure here only means ids show as generic labels.
  useEffect(() => {
    void allPages<{ sub: string; name: string }>("/v1/users", "users")
      .then((us) => setPeople(new Map(us.map((u) => [u.sub, u.name]))))
      .catch(() => undefined);
    void allPages<{ vehicleId: string; label: string }>("/v1/vehicles", "vehicles")
      .then((vs) => setVans(new Map(vs.map((v) => [v.vehicleId, v.label]))))
      .catch(() => undefined);
  }, []);

  const names: AuditNames = useMemo(
    () => ({
      people,
      vans,
      centres: new Map(centres.map((c) => [c.id, c.name])),
      shelters: new Map(shelters.map((s) => [s.id, s.name])),
    }),
    [people, vans, centres, shelters],
  );

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      try {
        const q = new URLSearchParams({ limit: String(PAGE), ...(from ? { cursor: from } : {}) });
        const page = await apiFetch<Page>(`/v1/audit/${day}?${q.toString()}`);
        setEvents((prev) => [...(from && prev ? prev : []), ...(page?.events ?? [])]);
        setCursor(page?.nextCursor ?? null);
        setError(null);
      } catch (err) {
        setError(
          err instanceof ApiError ? err.message : "Couldn't load the audit log. Check your connection and try again.",
        );
        if (!from) setEvents(null);
      } finally {
        setLoading(false);
      }
    },
    [day],
  );

  useEffect(() => {
    setEvents(null);
    setCursor(null);
    void load(null);
  }, [load]);

  const shown = (events ?? []).filter((e) => inCategory(e, category));

  return (
    <Panel id="audit" title="Audit log" meta={events ? `${shown.length}${cursor ? "+" : ""} on ${day}` : undefined}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[13px] text-ink-3">
          Day (UTC)
          <input
            type="date"
            value={day}
            min={bounds.min}
            max={bounds.max}
            onChange={(e) => {
              const v = e.target.value;
              if (v && v >= bounds.min && v <= bounds.max) setDay(v);
            }}
            className="tap h-9 rounded-md border border-line-strong bg-surface px-2.5 text-[14px] text-ink"
          />
        </label>
        <div role="group" aria-label="Filter the audit log" className="flex flex-wrap gap-1">
          {AUDIT_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                "tap h-7 cursor-pointer rounded px-2 text-[13px] font-medium",
                category === c.id ? "bg-route-soft text-route" : "text-ink-2 hover:bg-sunken",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-3 text-[13px] text-ink-3">
        Entries are kept for 400 days. Names come from current accounts and places; anything since removed shows as a
        generic label.
      </p>
      {error && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-[14px] text-short">
          {error}
          <Button onClick={() => void load(null)}>Try again</Button>
        </div>
      )}
      {events === null ? (
        !error && <p className="py-3 text-[14px] text-ink-3">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="py-3 text-[14px] text-ink-3">
          {events.length === 0
            ? "Nothing was recorded on this day."
            : cursor
              ? "Nothing of this kind in the entries loaded so far. Load more to look further back in the day."
              : "Nothing of this kind on this day."}
        </p>
      ) : (
        <ol className="-my-2 divide-y divide-line">
          {shown.map((e, i) => {
            const lines = detailLines(e, names);
            return (
              <li key={`${e.at}-${e.action}-${i}`} className="grid gap-x-3 py-2.5 sm:grid-cols-[84px_1fr]">
                <time dateTime={e.at} className="num text-[13px] text-ink-3">
                  {time(e.at)}
                </time>
                <div className="min-w-0">
                  <p className="text-[14px] text-ink">
                    <span className="font-medium">{actorName(e.actor, names)}</span> · {auditAction(e.action).label}
                    {e.target ? <span className="text-ink-2"> · {targetName(e.target, names)}</span> : null}
                  </p>
                  {lines.length > 0 && (
                    <ul className="mt-0.5 text-[13px] text-ink-3">
                      {lines.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {cursor && events && (
        <div className="mt-3">
          <Button disabled={loading} onClick={() => void load(cursor)}>
            {loading ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </Panel>
  );
}
