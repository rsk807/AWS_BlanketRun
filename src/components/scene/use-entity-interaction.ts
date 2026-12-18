"use client";

import { useEffect, useMemo, useRef } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { useVillageStore } from "@/store/village-store";
import type { EntityKind } from "@/types/domain";

/**
 * Shared pointer wiring for selectable scene entities.
 *
 * - Subscribes to boolean selectors only, so hovering one building no longer
 *   re-renders every other entity in the scene.
 * - Hover is cleared with an ownership check, so pointer-out from a previous
 *   object never clears the hover of the object now under the cursor.
 * - The cursor and hover state are restored if the entity unmounts while
 *   hovered (route change, HMR, data refresh).
 */
export function useEntityInteraction(kind: EntityKind, id: string) {
  const isSelected = useVillageStore(
    (s) => s.selectedEntity?.kind === kind && s.selectedEntity.id === id
  );
  const isHovered = useVillageStore(
    (s) => s.hoveredEntity?.kind === kind && s.hoveredEntity.id === id
  );
  const hoveringRef = useRef(false);

  useEffect(() => {
    return () => {
      if (hoveringRef.current) {
        hoveringRef.current = false;
        document.body.style.cursor = "";
        useVillageStore.getState().clearHoveredEntity(kind, id);
      }
    };
  }, [kind, id]);

  const handlers = useMemo(
    () => ({
      onClick: (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        useVillageStore.getState().selectEntity({ kind, id });
      },
      onPointerOver: (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        hoveringRef.current = true;
        useVillageStore.getState().setHoveredEntity({ kind, id });
        document.body.style.cursor = "pointer";
      },
      onPointerOut: () => {
        hoveringRef.current = false;
        useVillageStore.getState().clearHoveredEntity(kind, id);
        document.body.style.cursor = "";
      },
    }),
    [kind, id]
  );

  return { isSelected, isHovered, handlers };
}
