import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { Circle, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";

import { sameEntity } from "@/lib/entities";
import { shelterUrgency } from "@/lib/shelter-status";

import { clusterPoints, shelterMarkerSize } from "./cluster";

import type { RouteResult } from "@/services/routing";
import type { Delivery, DonationCentre, SelectedEntity, Shelter, ShelterUrgency } from "@/types/domain";
import type { LatLng } from "@blanketrun/domain";

/**
 * The geographic map. Loaded lazily and only in the browser (Leaflet touches
 * window at import). Tiles come from the OpenStreetMap standard tile server
 * with its required attribution: fine for a demo, not for production traffic
 * (see docs/web.md for the self-hosted PMTiles plan).
 *
 * Symbols: centres are squares, shelters are circles coloured by urgency and
 * sized by headcount. Nearby places merge into a numbered cluster when zoomed
 * out; the selected place never clusters, so it stays visible.
 */

export type MapLayer = "centres" | "shelters" | "route" | "planned" | "rings";

export interface GeoMapProps {
  centres: DonationCentre[];
  shelters: Shelter[];
  deliveries: Delivery[];
  layers: Record<MapLayer, boolean>;
  /** Shelters with these urgencies are shown. */
  urgencies: Record<ShelterUrgency, boolean>;
  /** Suggested additional need (blankets + jackets) per shelter, for the shortage rings. */
  shortage: Record<string, number>;
  selected: SelectedEntity;
  onSelect: (entity: NonNullable<SelectedEntity>) => void;
  route: RouteResult | null;
  /** Bump to refit every location into view. */
  fitNonce: number;
  /** Location to bring into view (search/list selection). */
  focus: LatLng | null;
}

const toTuple = (g: LatLng): [number, number] => [g.lat, g.lng];

interface Place {
  kind: "centre" | "shelter";
  id: string;
  name: string;
  geo: LatLng;
  urgency: ShelterUrgency | null;
  size: number;
  occupancy: number;
}

const URGENCY_RANK: Record<ShelterUrgency, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const URGENCY_WORD: Record<ShelterUrgency, string> = {
  CRITICAL: "critical",
  HIGH: "high need",
  MEDIUM: "elevated need",
  LOW: "normal",
};

function placeIcon(p: Place, selected: boolean) {
  const size = p.size + (selected ? 4 : 0);
  const shape = p.kind === "centre" ? "centre" : "shelter";
  const text = p.kind === "centre" ? "C" : String(p.occupancy);
  return L.divIcon({
    className: "",
    html: `<span class="ops-marker" data-shape="${shape}" data-urgency="${p.urgency ?? ""}" data-selected="${selected}" style="width:${size}px;height:${size}px">${text}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function clusterIcon(count: number, worst: ShelterUrgency | null) {
  const size = 34 + Math.min(10, count * 2);
  return L.divIcon({
    className: "",
    html: `<span class="ops-marker ops-cluster" data-urgency="${worst ?? ""}" style="width:${size}px;height:${size}px">${count}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function FitBounds({ points, nonce }: { points: LatLng[]; nonce: number }) {
  const map = useMap();
  // Refit only when asked (nonce) or when the set of locations changes, not
  // on every store update that rebuilds the array.
  const key = points.map((p) => `${p.lat},${p.lng}`).join(";");
  useEffect(() => {
    if (!key) return;
    const tuples = key.split(";").map((pair) => pair.split(",").map(Number) as [number, number]);
    map.fitBounds(L.latLngBounds(tuples), { padding: [48, 48], maxZoom: 14 });
  }, [map, nonce, key]);
  return null;
}

function FlyTo({ target }: { target: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    map.setView(toTuple(target), Math.max(map.getZoom(), 14), { animate: !reduce });
  }, [map, target]);
  return null;
}

function FitRoute({ route }: { route: RouteResult | null }) {
  const map = useMap();
  useEffect(() => {
    if (!route || route.path.length < 2) return;
    map.fitBounds(L.latLngBounds(route.path), { padding: [60, 60], maxZoom: 15 });
  }, [map, route]);
  return null;
}

/** Places, clustered for the current zoom. */
function PlaceMarkers({
  places,
  selected,
  onSelect,
}: {
  places: Place[];
  selected: SelectedEntity;
  onSelect: (entity: NonNullable<SelectedEntity>) => void;
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  const clusters = useMemo(() => {
    const free = places.filter((p) => !sameEntity(selected, { kind: p.kind, id: p.id }));
    const pinned = places.filter((p) => sameEntity(selected, { kind: p.kind, id: p.id }));
    const pts = free.map((p) => {
      const pt = map.project(toTuple(p.geo), zoom);
      return { x: pt.x, y: pt.y, item: p };
    });
    // Clustering stops once you are close enough to tell places apart.
    const radius = zoom >= 15 ? 0 : 46;
    return [
      ...clusterPoints(pts, radius).map((c) => ({ ...c, latlng: map.unproject([c.x, c.y], zoom) })),
      ...pinned.map((p) => ({ x: 0, y: 0, items: [p], latlng: L.latLng(toTuple(p.geo)) })),
    ];
  }, [places, selected, map, zoom]);

  return (
    <>
      {clusters.map((c) => {
        if (c.items.length === 1) {
          const p = c.items[0];
          const isSelected = sameEntity(selected, { kind: p.kind, id: p.id });
          const what =
            p.kind === "centre"
              ? `Collection centre: ${p.name}`
              : `Shelter: ${p.name}, ${p.occupancy} people, ${URGENCY_WORD[p.urgency ?? "LOW"]}`;
          return (
            <Marker
              key={`${p.kind}:${p.id}`}
              position={toTuple(p.geo)}
              title={p.name}
              alt={what}
              zIndexOffset={isSelected ? 1000 : p.kind === "shelter" ? 100 : 0}
              icon={placeIcon(p, isSelected)}
              eventHandlers={{ click: () => onSelect({ kind: p.kind, id: p.id }) }}
            >
              <Tooltip direction="top" offset={[0, -p.size / 2 - 2]}>
                {what}
              </Tooltip>
            </Marker>
          );
        }
        const worst =
          c.items
            .map((p) => p.urgency)
            .filter((u): u is ShelterUrgency => !!u)
            .toSorted((a, b) => URGENCY_RANK[a] - URGENCY_RANK[b])[0] ?? null;
        const names = c.items.map((p) => p.name).join(", ");
        return (
          <Marker
            key={c.items.map((p) => p.id).join("|")}
            position={c.latlng}
            title={`${c.items.length} places: ${names}`}
            alt={`${c.items.length} places grouped: ${names}. Select to zoom in.`}
            zIndexOffset={500}
            icon={clusterIcon(c.items.length, worst)}
            eventHandlers={{
              click: () => {
                const bounds = L.latLngBounds(c.items.map((p) => toTuple(p.geo)));
                map.fitBounds(bounds, { padding: [70, 70], maxZoom: Math.max(zoom + 2, 15) });
              },
            }}
          >
            <Tooltip direction="top" offset={[0, -20]}>
              {c.items.length} places: {names}
            </Tooltip>
          </Marker>
        );
      })}
    </>
  );
}

/**
 * Leaflet 1.9 leaves a 250 ms zoom-transition timer running after the map is
 * removed. If the page changes mid-zoom, that timer fires on the removed map
 * and throws ("reading '_leaflet_pos'"). Marking the zoom as finished on
 * unmount makes the timer a no-op. (Pan and fly animations are already
 * cancelled by `remove()`, which react-leaflet calls before this cleanup.)
 */
/**
 * Keeps Leaflet in step with its container when side panels open or close.
 * The map is resized, never recreated, so zoom, centre and selection stay.
 */
function ResizeWatcher() {
  const map = useMap();
  useEffect(() => {
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    });
    ro.observe(map.getContainer());
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [map]);
  return null;
}

function AnimationGuard() {
  const map = useMap();
  useEffect(
    () => () => {
      (map as L.Map & { _animatingZoom?: boolean })._animatingZoom = false;
    },
    [map],
  );
  return null;
}

export default function GeoMap({
  centres,
  shelters,
  deliveries,
  layers,
  urgencies,
  shortage,
  selected,
  onSelect,
  route,
  fitNonce,
  focus,
}: GeoMapProps) {
  const points = useMemo(
    () => [...centres.map((c) => c.geo), ...shelters.map((s) => s.geo)].filter((g): g is LatLng => !!g),
    [centres, shelters],
  );
  const start: [number, number] = points[0] ? toTuple(points[0]) : [28.6139, 77.209];

  const places = useMemo<Place[]>(() => {
    const out: Place[] = [];
    if (layers.centres)
      for (const c of centres)
        if (c.geo)
          out.push({ kind: "centre", id: c.id, name: c.name, geo: c.geo, urgency: null, size: 26, occupancy: 0 });
    if (layers.shelters)
      for (const s of shelters) {
        const u = shelterUrgency(s);
        if (!s.geo || !urgencies[u]) continue;
        out.push({
          kind: "shelter",
          id: s.id,
          name: s.name,
          geo: s.geo,
          urgency: u,
          size: shelterMarkerSize(s.occupancy),
          occupancy: s.occupancy,
        });
      }
    return out;
  }, [centres, shelters, layers.centres, layers.shelters, urgencies]);

  // Planned trips for deliveries not yet completed: straight centre→shelter lines.
  const planned = useMemo(() => {
    if (!layers.planned) return [];
    return deliveries.flatMap((d) => {
      if (d.status === "DELIVERED") return [];
      const c = centres.find((x) => x.id === d.centreId)?.geo;
      const s = shelters.find((x) => x.id === d.shelterId)?.geo;
      return c && s ? [{ id: d.id, label: d.vehicleLabel, path: [toTuple(c), toTuple(s)] as [number, number][] }] : [];
    });
  }, [deliveries, centres, shelters, layers.planned]);

  return (
    <MapContainer
      center={start}
      zoom={12}
      className="h-full w-full"
      scrollWheelZoom
      keyboard
      attributionControl
      aria-label="Geographic map of collection centres, shelters and planned delivery routes"
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      <FitBounds points={points} nonce={fitNonce} />
      <FlyTo target={focus} />
      <FitRoute route={route} />

      {layers.rings &&
        shelters.map((s) => {
          const need = shortage[s.id] ?? 0;
          if (!s.geo || need <= 0 || !urgencies[shelterUrgency(s)]) return null;
          return (
            <Circle
              key={`ring:${s.id}`}
              center={toTuple(s.geo)}
              radius={Math.min(900, 160 + Math.sqrt(need) * 55)}
              pathOptions={{ className: "ops-ring", weight: 1.5, fillOpacity: 0.12 }}
            >
              <Tooltip>
                {s.name}: {need} more items suggested for tonight
              </Tooltip>
            </Circle>
          );
        })}

      {planned.map((p) => (
        <Polyline
          key={p.id}
          positions={p.path}
          pathOptions={{ className: "ops-planned", weight: 2.5, dashArray: "2 7" }}
        >
          <Tooltip sticky>{p.label}: planned trip (straight line, not tracked)</Tooltip>
        </Polyline>
      ))}

      {layers.route && route && (
        <Polyline
          positions={route.path}
          pathOptions={{
            className: "ops-route",
            weight: 5,
            opacity: 0.9,
            dashArray: route.kind === "straight-line" ? "8 8" : undefined,
          }}
        />
      )}

      <PlaceMarkers places={places} selected={selected} onSelect={onSelect} />
      <ResizeWatcher />
      <AnimationGuard />
    </MapContainer>
  );
}
