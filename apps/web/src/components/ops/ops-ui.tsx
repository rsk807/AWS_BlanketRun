import { Link } from "@tanstack/react-router";
import { CloudSnow, Info } from "lucide-react";

import { Panel, StatusText, type Tone } from "@/components/dashboard/dashboard-ui";
import { formatLocalTime } from "@/lib/local-clock";
import { useColdWave, useSupplyGap, useTonight } from "@/lib/ops-selectors";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

import type { ItemGap, SupplyItem } from "@blanketrun/domain";

export const fmtTemp = (c: number) => `${c.toFixed(1)}°C`;

/** "Sat 20 Dec, 18:00" for a shelter-local wall-clock string. */
export function fmtLocalWallClock(local: string) {
  const d = new Date(`${local}:00Z`);
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(d);
}

export function fmtSigned(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

const ITEM_NAME: Record<SupplyItem, string> = { BLANKET: "Blankets", JACKET: "Jackets" };

/** Where the forecast came from, when it was retrieved, and whether it is fresh. */
export function ForecastProvenance({ className }: { className?: string }) {
  const tonight = useTonight();
  if (!tonight) return null;
  const freshness: Record<string, Tone> = { FRESH: "ok", STALE: "hold", EXPIRED: "short" };
  return (
    <p className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3", className)}>
      <span className="font-medium text-ink-2">
        {tonight.source === "sample" ? "Sample forecast (not live weather)" : "Open-Meteo forecast"}
      </span>
      <span>
        {tonight.source === "sample" ? "Generated" : "Retrieved"}{" "}
        <time className="mono" dateTime={tonight.retrievedAt}>
          {formatLocalTime(Date.parse(tonight.retrievedAt))}
        </time>
      </span>
      <StatusText tone={freshness[tonight.freshness] ?? "neutral"}>{tonight.freshness.toLowerCase()}</StatusText>
    </p>
  );
}

function LedgerRow({
  label,
  value,
  hint,
  strong,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  strong?: boolean;
  tone?: Tone;
}) {
  return (
    <div
      className={cn("grid grid-cols-[1fr_auto] items-baseline gap-x-3 py-1.5", strong && "border-t border-line pt-2")}
    >
      <dt className={cn("text-[14px]", strong ? "font-medium text-ink" : "text-ink-2")}>
        {label}
        {hint && <span className="block text-[12px] font-normal text-ink-3">{hint}</span>}
      </dt>
      <dd
        className={cn(
          "num text-right text-[14px]",
          strong ? "text-[16px] font-semibold" : "font-medium text-ink",
          tone === "short" && "text-short",
          tone === "ok" && "text-ok",
          tone === "hold" && "text-hold",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function balanceWords(n: number) {
  if (n < 0) return { text: `${Math.abs(n)} short`, tone: "short" as const };
  if (n === 0) return { text: "exactly covered", tone: "hold" as const };
  return { text: `${n} spare`, tone: "ok" as const };
}

function ItemLedger({ item, gap }: { item: SupplyItem; gap: ItemGap }) {
  const withPending = balanceWords(gap.balanceIncludingPending);
  const approved = balanceWords(gap.balanceApproved);
  const need = gap.uncoveredIncludingPending;
  const supply = gap.centreAvailable;
  const scale = Math.max(need, supply, 1);
  return (
    <div className="min-w-0">
      <h3 className="mb-1 flex items-baseline justify-between text-[14px] font-medium text-ink">
        {ITEM_NAME[item]}
        <StatusText tone={withPending.tone}>{withPending.text}</StatusText>
      </h3>
      {/* Uncovered demand against free stock, on one scale. */}
      <div className="mb-2 space-y-1" aria-hidden>
        <div className="flex items-center gap-2">
          <span className="w-16 text-[12px] text-ink-3">Needed</span>
          <span
            className={cn("h-2 rounded-sm", need > supply ? "bg-short" : "bg-series-2")}
            style={{ width: `${(need / scale) * 100}%` }}
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="w-16 text-[12px] text-ink-3">Free</span>
          <span className="h-2 rounded-sm bg-series-1" style={{ width: `${(supply / scale) * 100}%` }} />
        </div>
      </div>
      <dl>
        <LedgerRow
          label="Total requirement tonight"
          value={gap.totalRequirement}
          hint="occupancy × target per person"
        />
        <LedgerRow label="Already at shelters" value={gap.existingShelterStock} />
        <LedgerRow
          label="Recommended additional"
          value={gap.suggestedAdditional}
          hint="requirement − shelter stock, per shelter"
        />
        <LedgerRow label="Approved, still outstanding" value={gap.approvedOutstanding} />
        <LedgerRow
          label="Awaiting shelter review"
          value={gap.pendingSuggestions}
          tone={gap.pendingSuggestions ? "hold" : undefined}
        />
        <LedgerRow
          label="Reserved or on the road"
          value={gap.reservedForDelivery}
          hint="counts only toward its own shelter"
        />
        <LedgerRow
          label="Free at collection centres"
          value={gap.centreAvailable}
          hint={`${gap.centreHeld} held by reservations, not counted`}
        />
        <LedgerRow
          label="Balance, approved + pending"
          value={fmtSigned(gap.balanceIncludingPending)}
          strong
          tone={withPending.tone}
        />
        <LedgerRow label="Balance, approved only" value={fmtSigned(gap.balanceApproved)} tone={approved.tone} />
      </dl>
    </div>
  );
}

/** Approved and suggested demand against free stock, per item. */
export function DemandSupplyPanel({ className }: { className?: string }) {
  const gap = useSupplyGap();
  const status = useVillageStore((s) => s.opsStatus);
  return (
    <Panel
      id="demand-supply"
      title="Demand against available supply"
      meta={<ForecastProvenance />}
      className={className}
    >
      {!gap ? (
        <p className="py-6 text-center text-[14px] text-ink-3">
          {status === "error" ? "Demand data could not be loaded." : "Loading tonight's demand…"}
        </p>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <ItemLedger item="BLANKET" gap={gap.BLANKET} />
            <ItemLedger item="JACKET" gap={gap.JACKET} />
          </div>
          <details className="mt-3 text-[13px] text-ink-3">
            <summary className="tap inline-flex cursor-pointer items-center gap-1 font-medium text-ink-2">
              <Info className="size-3.5" aria-hidden /> How the balance is calculated
            </summary>
            <p className="mt-1.5 leading-relaxed">
              For each shelter, outstanding demand is its approved quantity minus what has arrived since approval, or
              the system suggestion while the shelter has not reviewed it yet. Stock reserved or already on the road for
              that shelter covers it first, and only that shelter. What is left is compared with stock that is free at
              collection centres. Shelter stock is subtracted once, inside the suggestion; held stock is never counted
              as available.
            </p>
          </details>
        </>
      )}
    </Panel>
  );
}

/** Raised when the forecast shows a meaningful drop within 72 hours. */
export function ColdWaveAlert({ compact = false }: { compact?: boolean }) {
  const wave = useColdWave();
  const shelters = useVillageStore((s) => s.shelters);
  if (!wave || !wave.active) return null;
  const names = wave.affected.map((a) => shelters.find((s) => s.id === a.shelterId)?.name ?? a.shelterId);
  const shortage = wave.projectedShortage;
  return (
    <section aria-labelledby="cold-wave-title" className="rounded-lg border border-line bg-surface px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <CloudSnow className="mt-0.5 size-5 shrink-0 text-route" aria-hidden />
          <div className="min-w-0">
            <h2 id="cold-wave-title" className="text-[16px] font-medium text-ink">
              Cold wave expected in about {wave.hoursAhead} hours
            </h2>
            <p className="mt-0.5 text-[14px] text-ink-2">
              Forecast low <span className="num font-medium text-ink">{fmtTemp(wave.expectedMinC)}</span> on the night
              starting {fmtLocalWallClock(wave.expectedNightStartLocal)} (shelter local time). Affects{" "}
              {names.join(", ")}.
            </p>
          </div>
        </div>
        {!compact && (
          <Link
            to="/shelters"
            className="tap inline-flex items-center text-[14px] font-medium text-route hover:underline"
          >
            Review shelter demand
          </Link>
        )}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-[14px] sm:grid-cols-4">
        <div>
          <dt className="text-ink-3">Extra blankets that night</dt>
          <dd className="num font-semibold text-ink">{wave.projectedAdditional.BLANKET}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Extra jackets that night</dt>
          <dd className="num font-semibold text-ink">{wave.projectedAdditional.JACKET}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Projected blanket shortage</dt>
          <dd className={cn("num font-semibold", shortage.BLANKET ? "text-short" : "text-ink")}>{shortage.BLANKET}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Projected jacket shortage</dt>
          <dd className={cn("num font-semibold", shortage.JACKET ? "text-short" : "text-ink")}>{shortage.JACKET}</dd>
        </div>
      </dl>
      {(shortage.BLANKET > 0 || shortage.JACKET > 0) && (
        <p className="mt-2 text-[14px] text-ink">
          <span className="font-medium">Suggested collection drive:</span>{" "}
          {[
            shortage.BLANKET ? `${shortage.BLANKET} blankets` : null,
            shortage.JACKET ? `${shortage.JACKET} jackets` : null,
          ]
            .filter(Boolean)
            .join(" and ")}{" "}
          before that night.
        </p>
      )}
      <p className="mt-2 text-[12px] text-ink-3">
        Forecasts change. Freshness: {wave.worstFreshness.toLowerCase()}, forecast from{" "}
        <time className="mono" dateTime={wave.oldestRetrievedAt}>
          {formatLocalTime(Date.parse(wave.oldestRetrievedAt))}
        </time>
        . Shortage compares that night&apos;s requirement with shelter stock, inbound deliveries and free centre stock.
      </p>
    </section>
  );
}
