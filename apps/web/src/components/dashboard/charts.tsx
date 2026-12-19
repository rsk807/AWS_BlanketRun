import { Table2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { linear, niceTicks } from "@/lib/chart-scale";
import { cn } from "@/lib/utils";

/**
 * Small, dependency-free SVG charts for the dashboard.
 *
 * Conventions (see the dataviz rules in the PR description):
 * - One y-axis per chart. Two measures of different units are two charts.
 * - Categorical colours come from --series-1..4 in a fixed order and follow
 *   the entity, never its rank. Status colours are not used for series.
 * - Every chart has a title, units, a legend for two or more series, a
 *   hover/focus tooltip, a table view, and loading / empty / error states.
 * - Text uses the ink tokens, never the series colour.
 */

export interface Series {
  key: string;
  label: string;
  /** A CSS colour, normally var(--series-n). */
  color: string;
}

export type ChartState = "loading" | "error" | "empty" | "ready";

export interface ChartTable {
  caption: string;
  columns: string[];
  rows: (string | number)[][];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-IN") : n.toFixed(1));

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "tap inline-flex h-7 cursor-pointer items-center rounded px-2.5 text-[13px] font-medium transition-colors",
            value === o.id ? "bg-surface text-ink shadow-[0_0_0_1px_var(--line)]" : "text-ink-3 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Legend({ series, extra }: { series: Series[]; extra?: ReactNode }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
      {extra}
    </ul>
  );
}

export function SampleBadge({ children = "Sample" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded border border-line px-1.5 py-px text-[12px] font-normal text-ink-3">
      {children}
    </span>
  );
}

/** Title, units, filters, legend, table toggle and state handling around a chart. */
export function ChartFrame({
  title,
  unit,
  sample,
  filters,
  legend,
  state = "ready",
  emptyText = "Nothing to show yet.",
  table,
  children,
  className,
  tour,
  height = 220,
}: {
  title: string;
  unit: string;
  sample?: string;
  filters?: ReactNode;
  legend?: ReactNode;
  state?: ChartState;
  emptyText?: string;
  table: ChartTable;
  children: ReactNode;
  className?: string;
  tour?: string;
  height?: number;
}) {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-tour={tour}
      className={cn("flex min-w-0 flex-col rounded-lg border border-line bg-surface", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pb-2 pt-3">
        <div className="min-w-0">
          <h2 id={titleId} className="flex flex-wrap items-center gap-2 text-[16px] font-medium text-ink">
            {title}
            {sample && <SampleBadge>{sample}</SampleBadge>}
          </h2>
          <p className="text-[13px] text-ink-3">{unit}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filters}
          <button
            type="button"
            aria-pressed={showTable}
            onClick={() => setShowTable((v) => !v)}
            className={cn(
              "tap inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] font-medium",
              showTable ? "bg-sunken text-ink" : "text-ink-3 hover:bg-sunken hover:text-ink",
            )}
          >
            <Table2 className="size-4" aria-hidden />
            Table
          </button>
        </div>
      </div>
      {legend && state === "ready" && !showTable && <div className="px-4 pb-1">{legend}</div>}
      <div className="min-w-0 flex-1 px-4 pb-4 pt-1" style={{ minHeight: height }}>
        {state === "loading" ? (
          <div className="grid h-full min-h-[inherit] place-items-center text-[14px] text-ink-3" role="status">
            Loading…
          </div>
        ) : state === "error" ? (
          <div className="grid h-full min-h-[inherit] place-items-center text-[14px] text-short" role="alert">
            This chart could not be calculated.
          </div>
        ) : state === "empty" ? (
          <div className="grid h-full min-h-[inherit] place-items-center text-center text-[14px] text-ink-3">
            {emptyText}
          </div>
        ) : showTable ? (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[320px] text-[14px]">
              <caption className="sr-only">{table.caption}</caption>
              <thead>
                <tr className="text-left text-[13px] text-ink-3">
                  {table.columns.map((c, i) => (
                    <th key={c} scope="col" className={cn("py-1.5 font-medium", i > 0 && "text-right")}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r) => (
                  <tr key={String(r[0])} className="border-t border-line">
                    {r.map((cell, i) =>
                      i === 0 ? (
                        <th key={i} scope="row" className="py-1.5 text-left font-medium text-ink">
                          {cell}
                        </th>
                      ) : (
                        <td key={i} className="num py-1.5 text-right text-ink-2">
                          {typeof cell === "number" ? fmt(cell) : cell}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const w = 210;
  const left = Math.min(Math.max(0, x - w / 2), Math.max(0, width - w));
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 rounded-md border border-line bg-surface px-2.5 py-2 text-[13px] text-ink shadow-[var(--shadow-pop)]"
      style={{ left, top: y, width: w }}
    >
      {children}
    </div>
  );
}

function TooltipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1.5 text-ink-2">
        {color && <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: color }} />}
        <span className="truncate">{label}</span>
      </span>
      <span className="num font-medium">{value}</span>
    </div>
  );
}

export interface BarRow {
  key: string;
  label: string;
  /** Values per series, in series order. */
  values: number[];
  /** Optional target drawn as a muted track behind the bar (e.g. tonight's requirement). */
  target?: number;
}

/**
 * Horizontal bars, one row per category, series stacked left to right with a
 * 2px surface gap. With targets, a muted track shows the whole requirement.
 */
export function BarChart({
  rows,
  series,
  targetLabel,
  unit,
  valueText,
  rowHeight = 34,
  barHeight = 14,
}: {
  rows: BarRow[];
  series: Series[];
  targetLabel?: string;
  unit: string;
  valueText?: (row: BarRow) => string;
  /** Taller rows for the one main chart on a page. */
  rowHeight?: number;
  barHeight?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const labelW = Math.min(184, Math.max(96, width * 0.3));
  const valueW = 70;
  const plotW = Math.max(40, width - labelW - valueW - 12);
  const max = Math.max(
    1,
    ...rows.map((r) =>
      Math.max(
        r.target ?? 0,
        r.values.reduce((a, b) => a + b, 0),
      ),
    ),
  );
  const ticks = niceTicks(0, max, width < 420 ? 2 : 4);
  const x = linear(0, ticks.at(-1)!, 0, plotW);
  const rowH = rowHeight;
  const barH = barHeight;
  const h = rows.length * rowH + 22;

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg
          width={width}
          height={h}
          role="list"
          aria-label={`Bar chart, ${unit}. Use the table view for exact values.`}
        >
          <g transform={`translate(${labelW + 8},0)`}>
            {ticks.map((t) => (
              <g key={t} transform={`translate(${x(t)},0)`}>
                <line
                  y1={0}
                  y2={rows.length * rowH}
                  stroke="var(--line)"
                  strokeDasharray={t === 0 ? undefined : "2 3"}
                />
                <text y={rows.length * rowH + 16} textAnchor="middle" className="fill-[var(--ink-3)] text-[12px]">
                  {fmt(t)}
                </text>
              </g>
            ))}
          </g>
          {rows.map((r, i) => {
            const y = i * rowH + (rowH - barH) / 2;
            let acc = 0;
            return (
              <g
                key={r.key}
                tabIndex={0}
                role="listitem"
                aria-label={`${r.label}: ${valueText ? valueText(r) : r.values.map((v, k) => `${series[k]?.label} ${v}`).join(", ")}`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="outline-none [&:focus-visible>rect.hit]:stroke-[var(--focus)]"
              >
                <rect
                  className="hit"
                  x={0}
                  y={i * rowH}
                  width={width}
                  height={rowH}
                  fill="transparent"
                  strokeWidth={2}
                  rx={6}
                />
                <text x={0} y={y + barH / 2 + 4.5} className="fill-[var(--ink)] text-[14px]">
                  {r.label.length > 22 && width < 520 ? `${r.label.slice(0, 20)}…` : r.label}
                </text>
                <g transform={`translate(${labelW + 8},${y})`}>
                  {r.target !== undefined && (
                    <rect width={Math.max(0, x(r.target))} height={barH} rx={4} fill="var(--series-muted)" />
                  )}
                  {r.values.map((v, k) => {
                    const x0 = x(acc);
                    acc += v;
                    const w = Math.max(0, x(acc) - x0 - (k < r.values.length - 1 && v > 0 ? 2 : 0));
                    return v > 0 ? (
                      <rect
                        key={k}
                        x={x0}
                        y={r.target !== undefined ? 3 : 0}
                        width={w}
                        height={r.target !== undefined ? barH - 6 : barH}
                        rx={r.target !== undefined ? 2 : 4}
                        fill={series[k]?.color}
                        opacity={hover === null || hover === i ? 1 : 0.55}
                      />
                    ) : null;
                  })}
                </g>
                <text
                  x={width - 2}
                  y={y + barH / 2 + 4.5}
                  textAnchor="end"
                  className="num fill-[var(--ink-2)] text-[14px] font-medium"
                >
                  {valueText ? valueText(r) : fmt(r.values.reduce((a, b) => a + b, 0))}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && rows[hover] && (
        <Tooltip x={labelW + plotW / 2} y={hover * rowH + rowH} width={width}>
          <p className="mb-1 font-medium">{rows[hover].label}</p>
          {rows[hover].target !== undefined && targetLabel && (
            <TooltipRow color="var(--series-muted)" label={targetLabel} value={fmt(rows[hover].target)} />
          )}
          {series.map((s, k) => (
            <TooltipRow key={s.key} color={s.color} label={s.label} value={fmt(rows[hover].values[k] ?? 0)} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}

export interface LineSeries extends Series {
  values: (number | null)[];
}

/**
 * Line chart over an ordinal x axis, with optional dashed reference lines.
 * A crosshair snaps to the nearest x on hover; arrow keys move it when the
 * chart has focus.
 */
export function LineChart({
  xLabels,
  series,
  unit,
  references = [],
  height = 200,
  yFormat = fmt,
  zeroBased = true,
}: {
  xLabels: string[];
  series: LineSeries[];
  unit: string;
  references?: { y: number; label: string }[];
  height?: number;
  yFormat?: (n: number) => string;
  zeroBased?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const refs = references.map((r) => r.y);
  const lo = Math.min(zeroBased ? 0 : Infinity, ...all, ...refs);
  const hi = Math.max(...all, ...refs, lo + 1);
  const ticks = niceTicks(lo, hi, 4);
  const padL = 36;
  const padB = 22;
  // Room on the right so the last centred x label ("Yesterday") is not clipped.
  const plotW = Math.max(40, width - padL - 32);
  const plotH = height - padB - 6;
  const n = xLabels.length;
  const x = linear(0, Math.max(1, n - 1), 0, plotW);
  const y = linear(ticks[0], ticks.at(-1)!, plotH, 0);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 70))));

  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const px = clientX - r.left - padL;
    setHover(Math.min(n - 1, Math.max(0, Math.round((px / plotW) * (n - 1)))));
  };

  return (
    <div
      ref={ref}
      className="relative outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
      tabIndex={0}
      aria-label={`Line chart, ${unit}. Arrow keys move through the values; the table view lists them all.`}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
        else if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
        else return;
        e.preventDefault();
      }}
      onBlur={() => setHover(null)}
      onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 && (
        <svg width={width} height={height} aria-hidden>
          <g transform={`translate(${padL},6)`}>
            {ticks.map((t) => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line x2={plotW} stroke="var(--line)" strokeDasharray={t === 0 ? undefined : "2 3"} />
                <text x={-6} y={4} textAnchor="end" className="num fill-[var(--ink-3)] text-[12px]">
                  {yFormat(t)}
                </text>
              </g>
            ))}
            {references.map((r) => (
              <g key={r.label} transform={`translate(0,${y(r.y)})`}>
                <line x2={plotW} stroke="var(--ink-3)" strokeDasharray="5 4" />
                <text x={plotW} y={-4} textAnchor="end" className="fill-[var(--ink-3)] text-[12px]">
                  {r.label}
                </text>
              </g>
            ))}
            {xLabels.map((l, i) =>
              i % every === 0 ? (
                <text
                  key={`${l}-${i}`}
                  x={x(i)}
                  y={plotH + 16}
                  textAnchor="middle"
                  className="fill-[var(--ink-3)] text-[12px]"
                >
                  {l}
                </text>
              ) : null,
            )}
            {series.map((s) => (
              <path
                key={s.key}
                d={path(s.values)}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ))}
            {hover !== null && (
              <>
                <line x1={x(hover)} x2={x(hover)} y2={plotH} stroke="var(--ink-3)" />
                {series.map((s) =>
                  s.values[hover] !== null && s.values[hover] !== undefined ? (
                    <circle
                      key={s.key}
                      cx={x(hover)}
                      cy={y(s.values[hover])}
                      r={4.5}
                      fill={s.color}
                      stroke="var(--surface)"
                      strokeWidth={2}
                    />
                  ) : null,
                )}
              </>
            )}
          </g>
        </svg>
      )}
      {hover !== null && (
        <Tooltip x={padL + x(hover)} y={8} width={width}>
          <p className="mb-1 font-medium">{xLabels[hover]}</p>
          {series.map((s) => (
            <TooltipRow
              key={s.key}
              color={s.color}
              label={s.label}
              value={s.values[hover] === null || s.values[hover] === undefined ? "—" : yFormat(s.values[hover])}
            />
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Grouped columns: for each category (a night, a day), one column per
 * series, 2px apart, rounded at the data end.
 */
export function ColumnChart({
  categories,
  series,
  values,
  unit,
  height = 180,
}: {
  categories: string[];
  series: Series[];
  /** values[seriesIndex][categoryIndex] */
  values: number[][];
  unit: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values.flat());
  const ticks = niceTicks(0, max, 3);
  const padL = 36;
  const padB = 22;
  const plotW = Math.max(40, width - padL - 8);
  const plotH = height - padB - 6;
  const y = linear(0, ticks.at(-1)!, plotH, 0);
  const band = plotW / Math.max(1, categories.length);
  const colW = Math.min(28, (band * 0.7 - (series.length - 1) * 2) / series.length);
  const groupW = colW * series.length + (series.length - 1) * 2;

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="list" aria-label={`Column chart, ${unit}`}>
          <g transform={`translate(${padL},6)`}>
            {ticks.map((t) => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line x2={plotW} stroke="var(--line)" strokeDasharray={t === 0 ? undefined : "2 3"} />
                <text x={-6} y={4} textAnchor="end" className="num fill-[var(--ink-3)] text-[12px]">
                  {fmt(t)}
                </text>
              </g>
            ))}
            {categories.map((c, i) => {
              const gx = i * band + (band - groupW) / 2;
              return (
                <g
                  key={c}
                  role="listitem"
                  tabIndex={0}
                  aria-label={`${c}: ${series.map((s, k) => `${s.label} ${values[k]?.[i] ?? 0}`).join(", ")}`}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="outline-none [&:focus-visible>rect.hit]:stroke-[var(--focus)]"
                >
                  <rect
                    className="hit"
                    x={i * band}
                    y={0}
                    width={band}
                    height={plotH}
                    fill="transparent"
                    strokeWidth={2}
                    rx={6}
                  />
                  {series.map((s, k) => {
                    const v = values[k]?.[i] ?? 0;
                    const top = y(v);
                    const h = Math.max(0, plotH - top);
                    const r = Math.min(4, h / 2, colW / 2);
                    const x0 = gx + k * (colW + 2);
                    // Rounded at the data end only, flat on the baseline.
                    const d = `M${x0},${plotH}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + colW - r}Q${x0 + colW},${top} ${x0 + colW},${top + r}V${plotH}Z`;
                    return h > 0 ? (
                      <path key={s.key} d={d} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.55} />
                    ) : null;
                  })}
                  <text
                    x={i * band + band / 2}
                    y={plotH + 16}
                    textAnchor="middle"
                    className="fill-[var(--ink-3)] text-[12px]"
                  >
                    {c}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {hover !== null && (
        <Tooltip x={padL + hover * band + band / 2} y={8} width={width}>
          <p className="mb-1 font-medium">{categories[hover]}</p>
          {series.map((s, k) => (
            <TooltipRow key={s.key} color={s.color} label={s.label} value={fmt(values[k]?.[hover] ?? 0)} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}
