import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { ITEM_LABEL } from "@/components/hud/hud-utils";
import { useVillageStore } from "@/store/village-store";

import type { EntityKind, SelectedEntity } from "@/types/domain";
import type { LatLng } from "@blanketrun/domain";

export interface EntityOption {
  kind: EntityKind;
  id: string;
  label: string;
  detail: string;
  group: "Collection centres" | "Shelters" | "Deliveries" | "Volunteers";
  /** Geographic position, when the entity has one. Vans and volunteers do not. */
  geo: LatLng | null;
}

/** Every selectable thing, in one list shared by the 3D village and the map. */
export function useEntityOptions(): EntityOption[] {
  const { centres, shelters, deliveries, volunteers } = useVillageStore(
    useShallow((s) => ({
      centres: s.centres,
      shelters: s.shelters,
      deliveries: s.deliveries,
      volunteers: s.volunteers,
    })),
  );
  return useMemo(
    () => [
      ...centres.map((c) => ({
        kind: "centre" as const,
        id: c.id,
        label: c.name,
        detail: c.district,
        group: "Collection centres" as const,
        geo: c.geo,
      })),
      ...shelters.map((s) => ({
        kind: "shelter" as const,
        id: s.id,
        label: s.name,
        detail: `${s.district} · ${s.occupancy} people`,
        group: "Shelters" as const,
        geo: s.geo,
      })),
      ...deliveries.map((d) => ({
        kind: "delivery" as const,
        id: d.id,
        label: d.vehicleLabel,
        detail: `${d.quantity} ${ITEM_LABEL[d.itemType]} → ${shelters.find((s) => s.id === d.shelterId)?.name ?? ""}`,
        group: "Deliveries" as const,
        geo: null,
      })),
      ...volunteers.map((v) => ({
        kind: "volunteer" as const,
        id: v.id,
        label: v.name,
        detail: v.role,
        group: "Volunteers" as const,
        geo: null,
      })),
    ],
    [centres, shelters, deliveries, volunteers],
  );
}

export function sameEntity(a: SelectedEntity, b: SelectedEntity) {
  return !!a && !!b && a.kind === b.kind && a.id === b.id;
}
