import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";

const STEPS = [
  {
    title: "Two volunteers claim the last blankets",
    body: "Both requests ask a collection centre for the same remaining stock at the same moment.",
  },
  {
    title: "One atomic, conditional write",
    body: (
      <>
        Each claim runs a DynamoDB{" "}
        <code className="font-mono text-amber-300">TransactWriteItems</code> that decrements stock only
        if <code className="font-mono text-sky-300">availableQty &gt;= :qty</code> and the item
        version still matches.
      </>
    ),
  },
  {
    title: "Exactly one claim wins",
    body: (
      <>
        The first commit returns <code className="font-mono text-emerald-300">201 Created</code>. The
        competing claim fails its condition and returns{" "}
        <code className="font-mono text-red-300">409 Conflict</code>, so stock is never oversold.
      </>
    ),
  },
  {
    title: "The village reflects the result",
    body: "A committed reservation dispatches a van along the road network on the village map.",
  },
];

export const Route = createFileRoute("/concurrency")({
  head: () => ({ meta: [{ title: "Concurrency | Blanket Run" }] }),
  component: ConcurrencyPage,
});

function ConcurrencyPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Concurrency"
        title="Reservations that cannot oversell"
        description="How Blanket Run will keep shared stock correct when many volunteers claim pickups at once."
      />

      <div className="mb-6 flex items-start gap-2.5 rounded-lg border border-white/[0.07] px-4 py-3 text-xs leading-relaxed text-slate-400">
        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-slate-500" aria-hidden />
        <p>
          <span className="font-medium text-slate-200">Planned, not yet built.</span> This page
          describes the reservation design for the AWS backend phase. No API Gateway, Lambda or
          DynamoDB resources are connected yet, so there is nothing live to test here.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Reservation flow</CardTitle>
          <CardDescription>What happens when two claims race for the same stock</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-x-8 gap-y-6 md:grid-cols-2">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3.5">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-white/[0.12] font-mono text-[11px] text-slate-300">
                  {i + 1}
                </span>
                <div>
                  <h3 className="text-sm font-medium text-white">{step.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
