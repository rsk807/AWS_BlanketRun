import { createFileRoute } from "@tanstack/react-router";
import { Check, Pause, Play, RotateCcw, SkipForward, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Panel, ViewHeader } from "@/components/dashboard/dashboard-ui";
import { SCENARIOS, consistency, type Actor, type Scenario, type Step } from "@/lib/reservation-model";
import { pageHead } from "@/lib/site";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/concurrency")({
  head: () =>
    pageHead(
      "/concurrency",
      "Concurrency lab",
      "How claims on shared stock stay correct when volunteers reserve at the same moment.",
    ),
  component: ConcurrencyPage,
});

const STAGES: { id: Step["stage"] | "retry"; title: string; body: string }[] = [
  { id: "request", title: "Claim request", body: "POST /reservations with a client-generated request id." },
  {
    id: "transact",
    title: "TransactWriteItems",
    body: "Inventory update (availableQty >= :qty) and reservation put (attribute_not_exists) in one transaction.",
  },
  {
    id: "commit",
    title: "Commit",
    body: "Both conditions hold: stock moves to reserved and the record is written together.",
  },
  {
    id: "cancel",
    title: "Cancel",
    body: "Any failed condition cancels everything (TransactionCanceledException). Nothing is half-written.",
  },
  {
    id: "respond",
    title: "Respond",
    body: "201 on success, 409 when stock ran out, 200 with the original for a duplicate.",
  },
  {
    id: "retry",
    title: "Retry safely",
    body: "A colliding write (TransactionConflict) or lost response is retried with the same request id.",
  },
];

function StatusChip({ status }: { status?: 200 | 201 | 409 }) {
  if (!status) return null;
  return (
    <span
      className={cn(
        "num rounded-md px-1.5 py-0.5 text-[12px] font-semibold",
        status === 409 ? "bg-short-soft text-short" : "bg-ok-soft text-ok",
      )}
    >
      {status}
    </span>
  );
}

function ClaimLane({ scenario, actor, upTo }: { scenario: Scenario; actor: "A" | "B"; upTo: number }) {
  const claim = scenario.claims.find((c) => c.actor === actor);
  const mine = scenario.steps.slice(0, upTo + 1).filter((s) => s.actor === actor);
  const last = mine.filter((s) => s.status).at(-1);
  const active = scenario.steps[upTo]?.actor === actor;
  if (!claim) return <div className="hidden md:block" />;
  return (
    <div
      className={cn(
        "rounded-xl border px-4 py-3 transition-colors duration-300",
        active ? "border-route bg-route-soft" : "border-line bg-sunken",
      )}
    >
      <p className="eyebrow">Volunteer {actor}</p>
      <p className="mt-1 text-[16px] font-semibold text-ink">{claim.claimant}</p>
      <p className="num text-xs text-ink-3">
        wants {claim.qty} blankets · id {claim.requestId}
      </p>
      <div className="mt-2.5 flex min-h-6 items-center gap-2 text-xs">
        {last ? (
          <>
            <StatusChip status={last.status} />
            <span className="text-ink-2">{last.status === 409 ? "Rejected" : "Reserved"}</span>
          </>
        ) : (
          <span className="text-ink-3">{mine.length ? "Waiting for the database" : "Not sent yet"}</span>
        )}
      </div>
    </div>
  );
}

function ItemCard({ step, active }: { step: Step; active: boolean }) {
  return (
    <div
      className={cn(
        "rounded-xl border px-4 py-3 transition-colors duration-300",
        active ? "border-hold bg-hold-soft" : "border-line bg-sunken",
      )}
    >
      <p className="eyebrow">DynamoDB item</p>
      <p className="num mt-1 truncate text-[12px] text-ink-3">CENTRE#harbor · ITEM#THERMAL_BLANKET</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        {(
          [
            ["available", step.inventory.availableQty, "text-route"],
            ["reserved", step.inventory.reservedQty, "text-hold"],
            ["version", step.inventory.version, "text-ink"],
          ] as const
        ).map(([label, value, tone]) => (
          <div key={label} className="rounded-lg bg-sunken py-1.5">
            <p className={cn("num text-lg font-semibold transition-colors duration-300", tone)}>{value}</p>
            <p className="text-[12px] text-ink-3">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-ink-3">
        Reservations:{" "}
        <span className="num text-ink">
          {step.reservations.length === 0
            ? "none"
            : step.reservations.map((r) => `RES#${r.requestId} (${r.qty})`).join(", ")}
        </span>
      </p>
    </div>
  );
}

function ConcurrencyPage() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[1].id);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const reduced = usePrefersReducedMotion();
  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  const step = scenario.steps[index];
  const atEnd = index >= scenario.steps.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (atEnd) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setIndex((i) => i + 1), reduced ? 1600 : 1100);
    return () => window.clearTimeout(t);
  }, [playing, atEnd, reduced]);

  const choose = (id: string) => {
    setScenarioId(id);
    setIndex(0);
    setPlaying(false);
  };
  const checks = consistency(scenario, step);
  const stageActive = (id: string) => step.stage === id || (id === "retry" && step.title.includes("retries"));

  return (
    <div>
      <ViewHeader
        title="Concurrency lab"
        purpose="How claims on shared stock stay correct when volunteers reserve at the same moment."
      />

      <div className="mb-4 flex items-start gap-2.5 rounded-md border border-line bg-sunken px-4 py-2.5 text-xs text-ink-3">
        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
        <p>
          <span className="font-medium text-ink">Planned backend, modelled here.</span> This view runs a deterministic
          model of the conditional write in your browser. No AWS resources are called.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <Panel
          tour="concurrency-scenarios"
          title="Claim scenarios"
          meta={`Step ${index + 1} of ${scenario.steps.length}`}
          className="min-w-0 lg:col-span-8"
        >
          <div role="tablist" aria-label="Scenario" className="mb-3 flex flex-wrap gap-1.5">
            {SCENARIOS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={s.id === scenarioId}
                onClick={() => choose(s.id)}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  s.id === scenarioId ? "bg-sunken text-ink" : "text-ink-3 hover:bg-sunken hover:text-ink",
                )}
              >
                {s.title}
              </button>
            ))}
          </div>
          <p className="mb-3 text-xs leading-relaxed text-ink-3">{scenario.summary}</p>

          <div className="grid gap-3 md:grid-cols-3">
            <ClaimLane scenario={scenario} actor="A" upTo={index} />
            <ItemCard step={step} active={step.actor === "DB"} />
            <ClaimLane scenario={scenario} actor="B" upTo={index} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => (atEnd ? (setIndex(0), setPlaying(true)) : setPlaying((p) => !p))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-route-soft px-3 text-xs font-medium text-route hover:bg-route-soft"
            >
              {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {playing ? "Pause" : atEnd ? "Replay" : "Play"}
            </button>
            <button
              type="button"
              disabled={atEnd}
              onClick={() => setIndex((i) => Math.min(i + 1, scenario.steps.length - 1))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-ink-2 hover:bg-sunken disabled:cursor-default disabled:opacity-40"
            >
              <SkipForward className="size-3.5" /> Step
            </button>
            <button
              type="button"
              onClick={() => {
                setIndex(0);
                setPlaying(false);
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-ink-2 hover:bg-sunken"
            >
              <RotateCcw className="size-3.5" /> Restart
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <ol className="space-y-1">
              {scenario.steps.map((s, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => {
                      setIndex(i);
                      setPlaying(false);
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      i === index
                        ? "bg-sunken text-ink"
                        : i < index
                          ? "text-ink-2 hover:bg-sunken"
                          : "text-ink-3 hover:bg-sunken",
                    )}
                  >
                    <span className="num w-4 shrink-0 text-[12px] text-ink-3">{i + 1}</span>
                    <ActorTag actor={s.actor} />
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    <StatusChip status={s.status} />
                  </button>
                </li>
              ))}
            </ol>
            <pre className="num max-h-64 overflow-auto rounded-lg border border-line bg-sunken p-3 text-[12px] leading-relaxed text-ink-2">
              {step.code ?? step.title}
            </pre>
          </div>
        </Panel>

        <div className="min-w-0 space-y-4 lg:col-span-4">
          <Panel title="Transaction lifecycle">
            <ol className="space-y-2">
              {STAGES.map((st) => (
                <li
                  key={st.id}
                  className={cn(
                    "rounded-lg border-l-2 px-3 py-1.5 transition-colors duration-300",
                    stageActive(st.id) ? "border-route bg-route-soft" : "border-line",
                  )}
                >
                  <p className={cn("text-xs font-medium", stageActive(st.id) ? "text-ink" : "text-ink-2")}>
                    {st.title}
                  </p>
                  <p className="text-[12px] leading-snug text-ink-3">{st.body}</p>
                </li>
              ))}
            </ol>
          </Panel>

          <Panel title="Consistency check" meta="at this step">
            <ul className="space-y-2">
              {checks.map((c) => (
                <li key={c.label} className="flex items-start gap-2 text-xs">
                  {c.ok ? (
                    <Check className="mt-0.5 size-3.5 shrink-0 text-ok" />
                  ) : (
                    <X className="mt-0.5 size-3.5 shrink-0 text-short" />
                  )}
                  <div>
                    <p className="text-ink">{c.label}</p>
                    <p className="num text-[12px] text-ink-3">{c.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function ActorTag({ actor }: { actor: Actor }) {
  return (
    <span
      className={cn(
        "w-7 shrink-0 rounded px-1 text-center text-[12px] font-semibold",
        actor === "DB" ? "bg-hold-soft text-hold" : "bg-route-soft text-route",
      )}
    >
      {actor}
    </span>
  );
}
