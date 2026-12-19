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
import { WorkspacePanel } from "@/components/layout/WorkspacePanel";
import { useAuthUser } from "@/lib/auth-session";
import { useOpsActions } from "@/lib/ops-actions";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { ITEM_TYPE_LABEL } from "@/store/operations";
import { useVillageStore } from "@/store/village-store";

import type { GarmentSize, IntakeBatch, ItemType } from "@/types/domain";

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
      <div className="relative -mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[640px] text-[14px]">
          <caption className="sr-only">Stock at each collection centre by item and lifecycle stage</caption>
          <thead>
            <tr className="text-left text-[12px] text-ink-3">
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
                      className="py-2 pr-3 text-left align-top font-medium text-ink"
                    >
                      <span className="flex items-center gap-1">
                        {c.name}
                        <ShowInVillage entity={{ kind: "centre", id: c.id }} />
                      </span>
                      <span className="block text-[12px] font-normal text-ink-3">{c.district}</span>
                    </th>
                  ) : null}
                  <td className="py-1.5 pr-3 text-ink">{ITEM_TYPE_LABEL[i.itemType]}</td>
                  <td
                    className={cn(
                      "num py-1.5 pr-3 text-right font-semibold",
                      i.availableQty === 0 ? "text-short" : "text-ink",
                    )}
                  >
                    {i.availableQty}
                  </td>
                  <td
                    className={cn("num py-1.5 pr-3 text-right", i.reservedQty ? "font-medium text-hold" : "text-ink-3")}
                  >
                    {i.reservedQty}
                  </td>
                  <td className="num py-1.5 pr-3 text-right text-ink-2">{i.collectedQty}</td>
                  <td className="num py-1.5 pr-3 text-right text-ink-2">{i.deliveredQty}</td>
                  <td className="mono py-1.5 text-right text-[12px] text-ink-3">v{i.version}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12px] text-ink-3">
        Lifecycle: available → held (15-minute claim) → collected (on a van) → delivered (shelter PIN). A hold that is
        not collected in time goes back to available, exactly once. Every change bumps the version, which a future
        backend would use for conditional writes.
      </p>
    </Panel>
  );
}

/** One donation batch. Errors show on the row; the parent reports success, since the row changes to its checked view. */
function IntakeRow({ batch, onSuccess }: { batch: IntakeBatch; onSuccess: (message: string) => void }) {
  const ops = useOpsActions();
  const [busy, setBusy] = useState(false);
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
          <p className="text-[14px] font-medium text-ink">
            {batch.quantity} {ITEM_TYPE_LABEL[batch.itemType].toLowerCase()} · {centre?.name}
          </p>
          <StatusText tone="ok">Checked</StatusText>
        </div>
        <p className="text-[13px] text-ink-2">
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
          void (async () => {
            e.preventDefault();
            setBusy(true);
            const r = await ops.processIntake(batch.id, Number(accepted), size, rejected > 0 ? reasons : []);
            setBusy(false);
            if (r.ok) {
              setMsg(null);
              onSuccess(r.message);
            } else setMsg({ ok: false, text: r.message });
          })();
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p id={`${base}-title`} className="text-[14px] font-medium text-ink">
            {batch.quantity} {ITEM_TYPE_LABEL[batch.itemType].toLowerCase()} · {centre?.name}
          </p>
          <StatusText tone="hold">Awaiting checks</StatusText>
        </div>
        <p className="text-[13px] text-ink-3">
          Donor ref <span className="mono">{batch.donorRef || "none"}</span> · received {batch.receivedMinutesAgo} min{" "}
          {ops.live ? "ago" : "before the scenario started"}. No donor personal details are stored.
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label htmlFor={`${base}-acc`} className="flex flex-col gap-1 text-[13px] text-ink-3">
            Passed checks
            <input
              id={`${base}-acc`}
              inputMode="numeric"
              value={accepted}
              onChange={(e) => setAccepted(e.target.value)}
              className="tap num h-8 w-20 rounded-md border border-line-strong bg-surface px-2 text-[14px] text-ink"
            />
          </label>
          <label htmlFor={`${base}-size`} className="flex flex-col gap-1 text-[13px] text-ink-3">
            Sizing
            <select
              id={`${base}-size`}
              value={size}
              onChange={(e) => setSize(e.target.value as GarmentSize)}
              className="tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[14px] text-ink"
            >
              {SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="primary" disabled={busy}>
            Record checks
          </Button>
        </div>
        {rejected > 0 && rejected <= batch.quantity && (
          <fieldset className="mt-2">
            <legend className="text-[13px] text-ink-3">Why were {rejected} rejected?</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {REJECT_REASONS.map((r) => (
                <label key={r} className="tap inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-ink-2">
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
            className={cn("mt-2 text-[13px] font-medium", msg.ok ? "text-ok" : "text-short")}
          >
            {msg.text}
          </p>
        )}
      </form>
    </li>
  );
}

const DONATION_ITEMS: ItemType[] = ["THERMAL_BLANKET", "WINTER_COAT", "SLEEPING_BAG"];

/** Logs a donation batch. It joins the intake queue; nothing is available until checked. */
function AddDonation() {
  const allCentres = useVillageStore((s) => s.centres);
  const ops = useOpsActions();
  const user = useAuthUser();
  // Signed in, a centre manager logs donations only at their own centres (the API enforces it too).
  const centres =
    ops.live && user && user.role !== "PLATFORM_ADMIN"
      ? allCentres.filter((c) => user.centreIds.includes(c.id))
      : allCentres;
  const [picked, setCentreId] = useState("");
  // Live centres arrive after the first render, so fall back to the first one listed.
  const centreId = centres.some((c) => c.id === picked) ? picked : (centres[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [item, setItem] = useState<ItemType>("THERMAL_BLANKET");
  const [qty, setQty] = useState("20");
  const [donor, setDonor] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const field =
    "tap h-10 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[14px] text-ink focus-visible:outline-2";
  return (
    <Panel id="add-donation" title="Add donation" meta="Joins the intake queue">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          void (async () => {
            e.preventDefault();
            setBusy(true);
            const r = await ops.addDonation(centreId, item, Number(qty), donor);
            setBusy(false);
            setMsg({ ok: r.ok, text: r.message });
            if (r.ok) setDonor("");
          })();
        }}
      >
        <label className="text-[13px] font-medium text-ink-2">
          Collection centre
          <select value={centreId} onChange={(e) => setCentreId(e.target.value)} className={cn(field, "mt-1")}>
            {centres.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[13px] font-medium text-ink-2">
          Item
          <select value={item} onChange={(e) => setItem(e.target.value as ItemType)} className={cn(field, "mt-1")}>
            {DONATION_ITEMS.map((i) => (
              <option key={i} value={i}>
                {ITEM_TYPE_LABEL[i]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[13px] font-medium text-ink-2">
          Quantity
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={5000}
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className={cn(field, "num mt-1")}
          />
        </label>
        <label className="text-[13px] font-medium text-ink-2">
          Donor or drive (optional)
          <input
            value={donor}
            maxLength={80}
            onChange={(e) => setDonor(e.target.value)}
            placeholder="Walk-in donor"
            className={cn(field, "mt-1")}
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" variant="primary" className="h-9 px-4 text-[14px]" disabled={busy || !centreId}>
            {busy ? "Saving…" : "Log donation"}
          </Button>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={cn("text-[14px]", msg.ok ? "text-ok" : "text-short")}>
              {msg.text}
            </p>
          )}
        </div>
      </form>
    </Panel>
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
  const live = useVillageStore((s) => s.dataMode === "live");

  return (
    <div>
      <ViewHeader
        title="Inventory"
        purpose="Donated stock at each collection centre and where it is in its lifecycle."
      />
      <SourceNotice>
        {live
          ? "Live stock from Blanket Run. Intake checks show for centres you manage."
          : "Sample stock. Quantities change as the scenario runs and as you claim, collect and deliver."}
      </SourceNotice>
      <MetricStrip>
        <Metric label="Available" value={sum("availableQty")} sub="Free to claim" tone="ok" />
        <Metric label="Held" value={sum("reservedQty")} sub="Claimed, awaiting pickup" tone="hold" />
        <Metric label="Collected" value={sum("collectedQty")} sub="On vans" tone="route" />
        <Metric
          label="Delivered"
          value={sum("deliveredQty")}
          sub={live ? "Handed over in total" : "Handed over this session"}
        />
        <Metric label="Intake to check" value={pending} sub="Batches awaiting QA" tone={pending ? "hold" : "neutral"} />
      </MetricStrip>
      <div className="flex flex-col gap-5 xl:flex-row xl:gap-0">
        <div className="min-w-0 flex-1 space-y-5" data-tour="inventory-stock">
          <StockTable />
          <AddDonation />
        </div>
        <WorkspacePanel
          id="inventory-intake"
          side="right"
          label="intake checks"
          width={400}
          breakpoint="xl"
          togglePosition="top"
          className="pl-6"
        >
          <div data-tour="inventory-intake">
            <Panel id="intake" title="Intake checks" meta="Only checked items become available">
              {intake.length === 0 ? (
                <p className="py-4 text-center text-[14px] text-ink-3">No donations waiting.</p>
              ) : (
                <>
                  <p role="status" className="text-[13px] font-medium text-ok empty:hidden">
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
        </WorkspacePanel>
      </div>
    </div>
  );
}
