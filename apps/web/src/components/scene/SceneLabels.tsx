/**
 * Scene labels are rendered as plain DOM in the page's React root and
 * positioned imperatively every frame from 3D anchors.
 *
 * This deliberately avoids drei's <Html>: it creates a separate React root per
 * label and unmounts it synchronously from a layout effect. Toggling labels
 * on hover/selection (store updates that re-render the R3F tree) then triggers
 * "Attempted to synchronously unmount a root while React was already
 * rendering". Keeping all label DOM in one React tree removes that class of
 * error and keeps per-frame work to style writes only.
 */

import { useFrame, useThree } from "@react-three/fiber";
import React, { createContext, useCallback, useContext, useRef } from "react";
import * as THREE from "three";

import { ITEM_LABEL } from "@/components/hud/hud-utils";
import { shelterUrgency } from "@/lib/shelter-status";
import { cn } from "@/lib/utils";
import { useVillageStore } from "@/store/village-store";

interface LabelRegistry {
  anchors: React.RefObject<Map<string, THREE.Vector3>>;
  domElements: React.RefObject<Map<string, HTMLDivElement>>;
}

const LabelRegistryContext = createContext<LabelRegistry | null>(null);

export function LabelRegistryProvider({ children }: { children: React.ReactNode }) {
  const anchors = useRef<Map<string, THREE.Vector3>>(new Map());
  const domElements = useRef<Map<string, HTMLDivElement>>(new Map());
  const value = useRef<LabelRegistry>({ anchors, domElements }).current;

  return <LabelRegistryContext.Provider value={value}>{children}</LabelRegistryContext.Provider>;
}

/**
 * Registers a world-space anchor for a label id. The returned ref can be
 * mutated every frame for moving entities.
 */
export function useLabelAnchor(id: string, initialPos: [number, number, number]) {
  const registry = useContext(LabelRegistryContext);
  const vecRef = useRef(new THREE.Vector3(...initialPos));
  const [x, y, z] = initialPos;

  React.useEffect(() => {
    vecRef.current.set(x, y, z);
  }, [x, y, z]);

  React.useEffect(() => {
    if (!registry) return;
    const anchorsMap = registry.anchors.current;
    const vec = vecRef.current;
    anchorsMap.set(id, vec);
    return () => {
      // Only remove if another mount has not replaced it in the meantime.
      if (anchorsMap.get(id) === vec) anchorsMap.delete(id);
    };
  }, [registry, id]);

  return vecRef;
}

const EDGE_MARGIN = 8;
/** Ambient labels (not hovered or selected) give way when the camera is far out. */
const AMBIENT_MAX_DISTANCE = 78;

interface PanelRect {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Labels are anchored bottom-centre; hide them if any part would sit under a HUD panel. */
function overlapsPanel(x: number, y: number, w: number, h: number, panels: PanelRect[]) {
  const left = x - w / 2 - 4;
  const right = x + w / 2 + 4;
  const top = y - h - 4;
  const bottom = y + 4;
  return panels.some((p) => left < p.r && right > p.l && top < p.b && bottom > p.t);
}

export function SceneLabelProjector() {
  const registry = useContext(LabelRegistryContext);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const canvas = useThree((s) => s.gl.domElement);
  const projected = useRef(new THREE.Vector3());

  useFrame(() => {
    if (!registry) return;
    if (registry.domElements.current.size === 0) return;
    const halfW = size.width / 2;
    const halfH = size.height / 2;

    // HUD panels that labels must not show through (rects in canvas space).
    const origin = canvas.getBoundingClientRect();
    const panels: PanelRect[] = Array.from(document.querySelectorAll<HTMLElement>("[data-hud-panel]"), (el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left - origin.left, r: r.right - origin.left, t: r.top - origin.top, b: r.bottom - origin.top };
    });

    registry.domElements.current.forEach((el, id) => {
      const worldPos = registry.anchors.current.get(id);
      if (!worldPos) {
        el.style.visibility = "hidden";
        return;
      }

      projected.current.copy(worldPos).project(camera);
      const x = projected.current.x * halfW + halfW;
      const y = -projected.current.y * halfH + halfH;
      const offscreen =
        projected.current.z > 1 ||
        projected.current.z < -1 ||
        x < EDGE_MARGIN ||
        x > size.width - EDGE_MARGIN ||
        y < EDGE_MARGIN ||
        y > size.height - EDGE_MARGIN ||
        (el.dataset.ambient === "true" && camera.position.distanceTo(worldPos) > AMBIENT_MAX_DISTANCE) ||
        overlapsPanel(x, y, el.offsetWidth, el.offsetHeight, panels);

      if (offscreen) {
        el.style.visibility = "hidden";
        return;
      }
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      el.style.visibility = "visible";
    });
  });

  return null;
}

interface VisibleLabelItem {
  id: string;
  title: string;
  meta?: string;
  tone: "ice" | "amber" | "critical" | "neutral";
  /** Shown without hover or selection (e.g. a critical shelter). */
  ambient?: boolean;
}

function LabelChip({ item, registry }: { item: VisibleLabelItem; registry: LabelRegistry | null }) {
  const { id } = item;
  // Stable ref callback: registers once on mount, unregisters on unmount.
  const setNode = useCallback(
    (node: HTMLDivElement | null) => {
      if (!registry) return;
      const map = registry.domElements.current;
      if (node) map.set(id, node);
      else map.delete(id);
    },
    [registry, id],
  );

  return (
    <div
      ref={setNode}
      data-ambient={item.ambient ? "true" : undefined}
      style={{ visibility: "hidden", willChange: "transform" }}
      className="absolute left-0 top-0 flex select-none items-center gap-2 whitespace-nowrap rounded-md bg-[#0a1322]/85 px-2 py-1 text-[12px] leading-none text-slate-100 shadow-[0_4px_14px_-6px_rgba(0,0,0,0.6)] backdrop-blur-sm"
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          item.tone === "critical" && "bg-red-400",
          item.tone === "amber" && "bg-amber-400",
          item.tone === "ice" && "bg-sky-300",
          item.tone === "neutral" && "bg-slate-300",
        )}
      />
      <span className="font-medium text-white">{item.title}</span>
      {item.meta && <span className="num text-[11px] text-slate-400">{item.meta}</span>}
    </div>
  );
}

function isMatch(entity: { kind: string; id: string } | null, kind: string, id: string) {
  return entity?.kind === kind && entity.id === id;
}

export function SceneLabelOverlay() {
  const registry = useContext(LabelRegistryContext);
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const volunteers = useVillageStore((s) => s.volunteers);
  const deliveries = useVillageStore((s) => s.deliveries);
  const selectedEntity = useVillageStore((s) => s.selectedEntity);
  const hoveredEntity = useVillageStore((s) => s.hoveredEntity);
  const layers = useVillageStore((s) => s.layers);

  const active = (kind: string, id: string) => isMatch(selectedEntity, kind, id) || isMatch(hoveredEntity, kind, id);

  const items: VisibleLabelItem[] = [];

  for (const c of centres) {
    if (!layers.centres || !active("centre", c.id)) continue;
    const blankets = c.inventory
      .filter((i) => i.itemType === "THERMAL_BLANKET")
      .reduce((sum, i) => sum + i.availableQty, 0);
    items.push({ id: `centre:${c.id}`, title: c.name, meta: `${blankets} blankets`, tone: "ice" });
  }

  for (const s of shelters) {
    const urgency = shelterUrgency(s);
    const critical = urgency === "CRITICAL";
    if (!layers.shelters || (!critical && !active("shelter", s.id))) continue;
    items.push({
      ambient: !active("shelter", s.id),
      id: `shelter:${s.id}`,
      title: s.name,
      meta: critical
        ? "Critical"
        : s.capacity === null
          ? `${s.occupancy} tonight`
          : `${s.occupancy}/${s.capacity} beds`,
      tone: critical ? "critical" : urgency === "HIGH" ? "amber" : "ice",
    });
  }

  for (const v of volunteers) {
    if (!layers.volunteers || !active("volunteer", v.id)) continue;
    items.push({ id: `volunteer:${v.id}`, title: v.name, meta: v.role, tone: "neutral" });
  }

  for (const d of deliveries) {
    if (!layers.deliveries || !active("delivery", d.id)) continue;
    items.push({
      id: `delivery:${d.id}`,
      title: d.vehicleLabel,
      meta: `${d.quantity} ${ITEM_LABEL[d.itemType]}`,
      tone: "amber",
    });
  }

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {items.map((item) => (
        <LabelChip key={item.id} item={item} registry={registry} />
      ))}
    </div>
  );
}
