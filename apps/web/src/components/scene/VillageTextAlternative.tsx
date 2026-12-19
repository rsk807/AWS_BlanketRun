import { URGENCY_TONE } from "@/components/dashboard/dashboard-ui";
import { ITEM_LABEL, PHASE_META } from "@/components/hud/hud-utils";
import { shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { useVillageStore } from "@/store/village-store";

/**
 * Screen-reader description of what the 3D village shows, kept in step with
 * the live state. The canvas points at it with aria-describedby.
 */
export function VillageTextAlternative() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const status = useVillageStore((s) => s.simStatus);
  return (
    <div id="village-text-alternative" className="sr-only">
      <h2>What the village shows</h2>
      <h3>Collection centres</h3>
      <ul>
        {centres.map((c) => (
          <li key={c.id}>
            {c.name}:{" "}
            {c.inventory
              .map((i) => `${i.availableQty} ${ITEM_LABEL[i.itemType]} available, ${i.reservedQty} held`)
              .join("; ")}
          </li>
        ))}
      </ul>
      <h3>Shelters</h3>
      <ul>
        {shelters.map((s) => (
          <li key={s.id}>
            {s.name}, {s.occupancy} of {s.capacity} beds, urgency {URGENCY_TONE[shelterUrgency(s)].label}.{" "}
            {urgencyReason(s)}
          </li>
        ))}
      </ul>
      <h3>Delivery vans</h3>
      <ul>
        {deliveries.map((d) => (
          <li key={d.id}>
            {d.vehicleLabel}: {d.quantity} {ITEM_LABEL[d.itemType]} to{" "}
            {shelters.find((s) => s.id === d.shelterId)?.name}, {PHASE_META[status[d.id]?.phase ?? "waiting"].label}
          </li>
        ))}
      </ul>
    </div>
  );
}
