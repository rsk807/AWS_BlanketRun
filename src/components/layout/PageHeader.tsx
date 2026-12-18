import React from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { DATA_SOURCE } from "@/data/data-source";

export function PageHeader({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-6">
      <div className="max-w-2xl">
        <p className="text-xs font-medium text-slate-400">{eyebrow}</p>
        <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white sm:text-[1.7rem]">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
      </div>
      <Link
        to="/"
        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.05] hover:text-white"
      >
        <ArrowLeft className="size-3.5" />
        Village map
      </Link>
    </header>
  );
}

/** Makes clear that figures on the page come from the sample dataset. */
export function DataSourceNotice({ children }: { children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex items-start gap-2.5 rounded-lg border border-white/[0.07] px-4 py-3 text-xs leading-relaxed text-slate-400">
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-slate-500" aria-hidden />
      <p>
        <span className="font-medium text-slate-200">{DATA_SOURCE.label}.</span> {DATA_SOURCE.detail}
        {children ? <> {children}</> : null}
      </p>
    </div>
  );
}

export function StatTile({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "critical" | "amber";
  hint?: string;
}) {
  const color =
    tone === "critical" ? "text-red-300" : tone === "amber" ? "text-amber-300" : "text-white";
  return (
    <div className="px-4 py-3.5">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}
