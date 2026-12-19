import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";

import { sameEntity } from "@/lib/entities";
import { shelterUrgency } from "@/lib/shelter-status";

import type { RouteResult } from "@/services/routing";
import type { DonationCentre, SelectedEntity, Shelter, ShelterUrgency } from "@/types/domain";
import type { LatLng } from "@blanketrun/domain";

/**
 * The real geographic map. Loaded lazily and only in the browser (Leaflet
 * touches window at import). Tiles come from the OpenStreetMap standard tile
 * server with its required attribution; fine for a demo, not for heavy
 * production use (see the OSM tile usage policy).
 */

const URGENCY_COLOR: Record<ShelterUrgency, string> = {
  CRITICAL: "#b5432a",
  HIGH: "#b4730f",
  MEDIUM: "#1f5fa8",
  LOW: "#2f7a55",
};

function markerIcon(kind: "centre" | "shelter", color: string, selected: boolean, text: string) {
  const size = selected ? 30 : 26;
  return L.divIcon({
    className: "",
    html: `<span class="ops-marker" data-selected="${selected}" style="width:${size}px;height:${size}px;background:${color};border-radius:${kind === "centre" ? "6px" : "50%"}">${text}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

const toTuple = (g: LatLng): [number, number] => [g.lat, g.lng];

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
    map.setView(toTuple(target), Math.max(map.getZoom(), 13), { animate: !reduce });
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

export interface GeoMapProps {
  centres: DonationCentre[];
  shelters: Shelter[];
  show: { centres: boolean; shelters: boolean; routes: boolean };
  selected: SelectedEntity;
  onSelect: (entity: NonNullable<SelectedEntity>) => void;
  route: RouteResult | null;
  /** Bump to refit every location into view. */
  fitNonce: number;
  /** Location to bring into view (search/list selection). */
  focus: LatLng | null;
}

export default function GeoMap({ centres, shelters, show, selected, onSelect, route, fitNonce, focus }: GeoMapProps) {
  const points = useMemo(
    () => [...centres.map((c) => c.geo), ...shelters.map((s) => s.geo)].filter((g): g is LatLng => !!g),
    [centres, shelters],
  );
  const start: [number, number] = points[0] ? toTuple(points[0]) : [28.6139, 77.209];

  return (
    <MapContainer
      center={start}
      zoom={12}
      className="h-full w-full"
      scrollWheelZoom
      keyboard
      attributionControl
      aria-label="Geographic map of collection centres and shelters"
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      <FitBounds points={points} nonce={fitNonce} />
      <FlyTo target={focus} />
      <FitRoute route={route} />

      {show.routes && route && (
        <Polyline
          positions={route.path}
          pathOptions={{
            color: "#1f5fa8",
            weight: 5,
            opacity: 0.85,
            dashArray: route.kind === "straight-line" ? "8 8" : undefined,
          }}
        />
      )}

      {show.centres &&
        centres.map((c) =>
          c.geo ? (
            <Marker
              key={c.id}
              position={toTuple(c.geo)}
              title={c.name}
              alt={`Collection centre: ${c.name}`}
              icon={markerIcon("centre", "#3a4a5c", sameEntity(selected, { kind: "centre", id: c.id }), "C")}
              eventHandlers={{ click: () => onSelect({ kind: "centre", id: c.id }) }}
            >
              <Tooltip direction="top" offset={[0, -14]}>
                {c.name}
              </Tooltip>
            </Marker>
          ) : null,
        )}
      {show.shelters &&
        shelters.map((s) =>
          s.geo ? (
            <Marker
              key={s.id}
              position={toTuple(s.geo)}
              title={s.name}
              alt={`Shelter: ${s.name}`}
              icon={markerIcon(
                "shelter",
                URGENCY_COLOR[shelterUrgency(s)],
                sameEntity(selected, { kind: "shelter", id: s.id }),
                "S",
              )}
              eventHandlers={{ click: () => onSelect({ kind: "shelter", id: s.id }) }}
            >
              <Tooltip direction="top" offset={[0, -14]}>
                {s.name}
              </Tooltip>
            </Marker>
          ) : null,
        )}
    </MapContainer>
  );
}
