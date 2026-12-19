import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import {
  Button,
  Metric,
  MetricStrip,
  Panel,
  ShowInVillage,
  SourceNotice,
  StatusText,
  ViewHeader,
} from "@/components/dashboard/dashboard-ui";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { ITEM_TYPE_LABEL } from "@/store/operations";
import { useVillageStore } from "@/store/village-store";

import type { GarmentSize, IntakeBatch } from "@/types/domain";

export const Route = createFileRoute("/inventory")({
  head: () =>
    pageHead("/inventory", "Inventory", "Stock at each collection centre: available, held, collected and delivered."),
  component: InventoryPage,
});

const REJECT_REASONS = ["Damp or mouldy", "Torn or worn through", "Soiled", "Not winter-weight", "Wrong item type"];
const SIZES: { id: GarmentSize; label: string }[] = [
  { id: "ADULT", label: "Adult" },
  { id: "CHILD", label: "Child" },
  { id: "MIXED", label: "Mixed sizes" },
];

function StockTable() {
  const centres = useVillageStore((s) => s.centres);
  return (
    <Panel
      id="stock"
      title="Stock by centre"
      meta="Held stock is reserved for a volunteer and never counted as available"
    >
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[640px] text-[12.5px]">
          <caption className="sr-only">Stock at each collection centre by item and lifecycle stage</caption>
          <thead>
            <tr className="text-left text-[11px] text-ink-3">
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Centre
              </th>
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Item
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                Available
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                Held
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                Collected
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                Delivered
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Version
              </th>
            </tr>
          </thead>
          <tbody>
            {centres.flatMap((c) =>
              c.inventory.map((i, idx) => (
                <tr key={`${c.id}:${i.itemType}`} className={cn("border-line", idx === 0 && "border-t")}>
                  {idx === 0 ? (
                    <th
                      scope="rowgroup"
                      rowSpan={c.inventory.length}
                      className="py-2 pr-3 text-left align-top font-semibold text-ink"
                    >
                      <span className="flex items-center gap-1">
                        {c.name}
                        <ShowInVillage entity={{ kind: "centre", id: c.id }} />
                      </span>
                      <span className="block text-[11px] font-normal text-ink-3">{c.district}</span>
                    </th>
                  ) : null}
                  <td className="py-1.5 pr-3 text-ink">{ITEM_TYPE_LABEL[i.itemType]}</td>
                  <td
                    className={cn(
                      "num py-1.5 pr-3 text-right font-bold",
                      i.availableQty === 0 ? "text-short" : "text-ink",
                    )}
                  >
                    {i.availableQty}
                  </td>
                  <td
                    className={cn(
                      "num py-1.5 pr-3 text-right",
                      i.reservedQty ? "font-semibold text-hold" : "text-ink-3",
                    )}
                  >
                    {i.reservedQty}
                  </td>
                  <td className="num py-1.5 pr-3 text-right text-route">{i.collectedQty}</td>
                  <td className="num py-1.5 pr-3 text-right text-ok">{i.deliveredQty}</td>
                  <td className="mono py-1.5 text-right text-[11px] text-ink-3">v{i.version}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-ink-3">
        Lifecycle: available → held (15-minute claim) → collected (on a van) → delivered (shelter PIN). A hold that is
        not collected in time goes back to available, exactly once. Every change bumps the version, which a future
        backend would use for conditional writes.
      </p>
    </Panel>
  );
}

/** One donation batch. Errors show on the row; the parent reports success, since the row changes to its checked view. */
function IntakeRow({ batch, onSuccess }: { batch: IntakeBatch; onSuccess: (message: string) => void }) {
  const process = useVillageStore((s) => s.processIntake);
  const centre = useVillageStore((s) => s.centres.find((c) => c.id === batch.centreId));
  const [accepted, setAccepted] = useState(String(batch.quantity));
  const [size, setSize] = useState<GarmentSize>("ADULT");
  const [reasons, setReasons] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `intake-${batch.id}`;
  const rejected = batch.quantity - (Number(accepted) || 0);

  if (batch.status === "PROCESSED" && batch.result) {
    const r = batch.result;
    return (
      <li className="py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[13px] font-semibold text-ink">
            {batch.quantity} {ITEM_TYPE_LABEL[batch.itemType].toLowerCase()} · {centre?.name}
          </p>
          <StatusText tone="ok">Checked</StatusText>
        </div>
        <p className="text-[12px] text-ink-2">
          {r.accepted} accepted ({SIZES.find((s) => s.id === r.size)?.label.toLowerCase()}), {r.rejected} rejected
          {r.reasons.length > 0 && `: ${r.reasons.join(", ").toLowerCase()}`}.
        </p>
      </li>
    );
  }

  return (
    <li className="py-3">
      <form
        aria-labelledby={`${base}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          const r = process(batch.id, Number(accepted), size, rejected > 0 ? reasons : []);
          if (r.ok) {
            setMsg(null);
            onSuccess(r.message);
          } else setMsg({ ok: false, text: r.message });
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p id={`${base}-title`} className="text-[13px] font-semibold text-ink">
            {batch.quantity} {ITEM_TYPE_LABEL[batch.itemType].toLowerCase()} · {centre?.name}
          </p>
          <StatusText tone="hold">Awaiting checks</StatusText>
        </div>
        <p className="text-[11.5px] text-ink-3">
          Donor ref <span className="mono">{batch.donorRef}</span> · received {batch.receivedMinutesAgo} min before the
          scenario started. No donor personal details are stored.
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label htmlFor={`${base}-acc`} className="flex flex-col gap-1 text-[11.5px] text-ink-3">
            Passed checks
            <input
              id={`${base}-acc`}
              inputMode="numeric"
              value={accepted}
              onChange={(e) => setAccepted(e.target.value)}
              className="tap num h-8 w-20 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-ink"
            />
          </label>
          <label htmlFor={`${base}-size`} className="flex flex-col gap-1 text-[11.5px] text-ink-3">
            Sizing
            <select
              id={`${base}-size`}
              value={size}
              onChange={(e) => setSize(e.target.value as GarmentSize)}
              className="tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-ink"
            >
              {SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="primary">
            Record checks
          </Button>
        </div>
        {rejected > 0 && rejected <= batch.quantity && (
          <fieldset className="mt-2">
            <legend className="text-[11.5px] text-ink-3">Why were {rejected} rejected?</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {REJECT_REASONS.map((r) => (
                <label key={r} className="tap inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={reasons.includes(r)}
                    onChange={() => setReasons((v) => (v.includes(r) ? v.filter((x) => x !== r) : [...v, r]))}
                    className="size-3.5 accent-[var(--route)]"
                  />
                  {r}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {msg && (
          <p
            role={msg.ok ? "status" : "alert"}
            className={cn("mt-2 text-[12px] font-semibold", msg.ok ? "text-ok" : "text-short")}
          >
            {msg.text}
          </p>
        )}
      </form>
    </li>
  );
}

function InventoryPage() {
  const centres = useVillageStore((s) => s.centres);
  const intake = useVillageStore((s) => s.intake);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const all = centres.flatMap((c) => c.inventory);
  const sum = (k: "availableQty" | "reservedQty" | "collectedQty" | "deliveredQty") =>
    all.reduce((n, i) => n + i[k], 0);
  const pending = intake.filter((b) => b.status === "PENDING").length;

  return (
    <div>
      <ViewHeader
        title="Inventory"
        purpose="Donated stock at each collection centre and where it is in its lifecycle."
      />
      <SourceNotice>
        Sample stock. Quantities change as the scenario runs and as you claim, collect and deliver.
      </SourceNotice>
      <MetricStrip>
        <Metric label="Available" value={sum("availableQty")} sub="Free to claim" tone="ok" />
        <Metric label="Held" value={sum("reservedQty")} sub="Claimed, awaiting pickup" tone="hold" />
        <Metric label="Collected" value={sum("collectedQty")} sub="On vans" tone="route" />
        <Metric label="Delivered" value={sum("deliveredQty")} sub="Handed over this session" />
        <Metric label="Intake to check" value={pending} sub="Batches awaiting QA" tone={pending ? "hold" : "neutral"} />
      </MetricStrip>
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <StockTable />
        </div>
        <div className="min-w-0 xl:col-span-4">
          <Panel id="intake" title="Intake checks" meta="Only checked items become available">
            {intake.length === 0 ? (
              <p className="py-4 text-center text-[12.5px] text-ink-3">No donations waiting.</p>
            ) : (
              <>
                <p role="status" className="text-[12px] font-semibold text-ok empty:hidden">
                  {lastResult}
                </p>
                <ul className={cn("divide-y divide-line", lastResult ? "-mb-3" : "-my-3")}>
                  {intake.map((b) => (
                    <IntakeRow key={b.id} batch={b} onSuccess={setLastResult} />
                  ))}
                </ul>
              </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
