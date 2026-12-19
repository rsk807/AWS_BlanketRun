import { Link, createFileRoute } from "@tanstack/react-router";
import { LocateFixed, MapPinOff, Route as RouteIcon } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { ShowInVillage, StatusText, URGENCY_TONE } from "@/components/dashboard/dashboard-ui";
import { ITEM_LABEL, PHASE_META } from "@/components/hud/hud-utils";
import { EntitySearch } from "@/components/navigation/EntitySearch";
import { ViewSwitch } from "@/components/navigation/ViewSwitch";
import { sameEntity, useEntityOptions, type EntityOption } from "@/lib/entities";
import { shelterUrgency, urgencyReason } from "@/lib/shelter-status";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";
import { getRoute, type RouteResult } from "@/services/routing";
import { useVillageStore } from "@/store/village-store";

import type { SelectedEntity } from "@/types/domain";
import type { LatLng } from "@blanketrun/domain";
import type { ReactNode } from "react";

export const Route = createFileRoute("/map")({
  head: () => pageHead("/map", "Live map", "Collection centres, shelters and delivery routes on an OpenStreetMap map."),
  component: MapPage,
});

// Leaflet needs window: load it only in the browser, after hydration.
const GeoMap = lazy(() => import("@/components/map/GeoMap"));
const noop = () => () => {};
const useIsClient = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

type Filter = "centres" | "shelters" | "routes";
const FILTER_LABEL: Record<Filter, string> = {
  centres: "Collection centres",
  shelters: "Shelters",
  routes: "Selected route",
};

/** The two ends of the trip that matters for the current selection, if any. */
function useRouteEnds(selected: SelectedEntity): { from: LatLng | null; to: LatLng | null; label: string } | null {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  return useMemo(() => {
    if (!selected) return null;
    let delivery = null;
    if (selected.kind === "delivery") delivery = deliveries.find((d) => d.id === selected.id);
    if (selected.kind === "volunteer")
      delivery = deliveries.find((d) => d.volunteerId === selected.id && d.status !== "DELIVERED");
    if (selected.kind === "shelter")
      delivery = deliveries.find((d) => d.shelterId === selected.id && d.status !== "DELIVERED");
    if (!delivery) return null;
    const c = centres.find((x) => x.id === delivery.centreId);
    const s = shelters.find((x) => x.id === delivery.shelterId);
    return {
      from: c?.geo ?? null,
      to: s?.geo ?? null,
      label: `${delivery.vehicleLabel}: ${c?.name ?? "centre"} → ${s?.name ?? "shelter"}`,
    };
  }, [selected, centres, shelters, deliveries]);
}

function RouteSummary({ route, loading, label }: { route: RouteResult | null; loading: boolean; label: string }) {
  return (
    <div className="mt-3 rounded-md border border-line bg-sunken px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
        <RouteIcon className="size-3.5 text-route" aria-hidden /> {label}
      </p>
      {loading ? (
        <p className="mt-1 text-[12px] text-ink-3">Finding a road route…</p>
      ) : !route ? (
        <p className="mt-1 text-[12px] text-ink-3">No route: one end has no location on record.</p>
      ) : (
        <>
          <p className="num mt-1 text-[13px] text-ink">
            <span className="font-bold">{route.distanceKm.toFixed(1)} km</span>
            {route.durationMin !== null && (
              <span className="text-ink-2"> · about {Math.round(route.durationMin)} min by road</span>
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-3">
            {route.kind === "road"
              ? `Road route from ${route.provider}.`
              : (route.note ?? "Straight-line distance, not a road route.")}
          </p>
        </>
      )}
    </div>
  );
}

type SelectedRoute = ReturnType<typeof useSelectedRoute>;

/** Road route (or labelled straight line) for the current selection's trip. */
function useSelectedRoute(selected: SelectedEntity) {
  const ends = useRouteEnds(selected);
  const [state, setState] = useState<{ key: string; route: RouteResult | null } | null>(null);
  const key = ends ? `${ends.from?.lat},${ends.from?.lng}>${ends.to?.lat},${ends.to?.lng}` : "";

  useEffect(() => {
    let live = true;
    if (ends) {
      void getRoute(ends.from, ends.to).then((route) => {
        if (live) setState({ key, route });
      });
    }
    return () => {
      live = false;
    };
  }, [ends, key]);

  const current = ends && state?.key === key ? state.route : null;
  return { ends, route: current, loading: !!ends && state?.key !== key };
}

function Details({ selected, trip }: { selected: SelectedEntity; trip: SelectedRoute }) {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const deliveries = useVillageStore((s) => s.deliveries);
  const volunteers = useVillageStore((s) => s.volunteers);
  const simStatus = useVillageStore((s) => s.simStatus);
  const { ends, route, loading } = trip;

  if (!selected) {
    return (
      <p className="text-[12.5px] leading-relaxed text-ink-3">
        Select a marker, a row in the list, or search to see details here. Selecting a shelter or van shows its delivery
        route.
      </p>
    );
  }

  let title = "";
  let body: ReactNode = null;
  if (selected.kind === "centre") {
    const c = centres.find((x) => x.id === selected.id);
    if (!c) return null;
    title = c.name;
    body = (
      <>
        <p className="text-[12px] text-ink-3">Collection centre · {c.district}</p>
        <table className="mt-2 w-full text-[12.5px]">
          <caption className="sr-only">Stock at {c.name}</caption>
          <thead>
            <tr className="text-left text-[11px] text-ink-3">
              <th className="py-1 font-medium">Item</th>
              <th className="py-1 text-right font-medium">Free</th>
              <th className="py-1 text-right font-medium">Held</th>
            </tr>
          </thead>
          <tbody>
            {c.inventory.map((i) => (
              <tr key={i.itemType} className="border-t border-line">
                <td className="py-1 text-ink">{ITEM_LABEL[i.itemType]}</td>
                <td className="num py-1 text-right font-semibold text-ink">{i.availableQty}</td>
                <td className="num py-1 text-right text-hold">{i.reservedQty}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!c.geo && <NoLocation />}
      </>
    );
  } else if (selected.kind === "shelter") {
    const s = shelters.find((x) => x.id === selected.id);
    if (!s) return null;
    const u = URGENCY_TONE[shelterUrgency(s)];
    title = s.name;
    body = (
      <>
        <p className="text-[12px] text-ink-3">
          Shelter · {s.district} · {s.occupancy} of {s.capacity} beds
        </p>
        <p className="mt-1.5">
          <StatusText tone={u.tone}>{u.label}</StatusText>
        </p>
        <p className="mt-1 text-[12.5px] text-ink-2">{urgencyReason(s)}</p>
        <p className="mt-1.5 text-[12px] text-ink-3">
          On hand: <span className="num text-ink">{s.stock.BLANKET}</span> blankets,{" "}
          <span className="num text-ink">{s.stock.JACKET}</span> jackets
        </p>
        <Link to="/shelters" className="tap mt-2 inline-flex text-[12.5px] font-semibold text-route hover:underline">
          Review demand
        </Link>
        {!s.geo && <NoLocation />}
      </>
    );
  } else if (selected.kind === "delivery") {
    const d = deliveries.find((x) => x.id === selected.id);
    if (!d) return null;
    title = d.vehicleLabel;
    body = (
      <>
        <p className="text-[12.5px] text-ink-2">
          {d.quantity} {ITEM_LABEL[d.itemType]}, driven by {d.volunteerName}
        </p>
        <p className="mt-1 text-[12px] text-ink-3">{PHASE_META[simStatus[d.id]?.phase ?? "waiting"].label}</p>
        <p className="mt-1.5 text-[11.5px] text-ink-3">
          Vans have no live GPS in this build, so the map shows the planned route, not the van&apos;s position.
        </p>
      </>
    );
  } else {
    const v = volunteers.find((x) => x.id === selected.id);
    if (!v) return null;
    title = v.name;
    body = (
      <>
        <p className="text-[12px] text-ink-3">{v.role}</p>
        <p className="mt-1.5 flex items-start gap-1.5 text-[12px] text-ink-2">
          <MapPinOff className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
          Location not shared. A volunteer&apos;s position appears only while they are on a run and have agreed to share
          it.
        </p>
      </>
    );
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-[15px] font-bold text-ink">{title}</h2>
        <ShowInVillage entity={selected} label={`Show ${title} in the 3D village`} />
      </div>
      <div className="mt-1">{body}</div>
      {ends && <RouteSummary route={route} loading={loading} label={ends.label} />}
    </div>
  );
}

function NoLocation() {
  return (
    <p className="mt-2 flex items-center gap-1.5 text-[12px] text-hold">
      <MapPinOff className="size-3.5" aria-hidden /> No location on record, so it is not on the map.
    </p>
  );
}

function MapPage() {
  const centres = useVillageStore((s) => s.centres);
  const shelters = useVillageStore((s) => s.shelters);
  const selected = useVillageStore((s) => s.selectedEntity);
  const selectEntity = useVillageStore((s) => s.selectEntity);
  const trip = useSelectedRoute(selected);
  const options = useEntityOptions();
  const client = useIsClient();
  const [filters, setFilters] = useState<Record<Filter, boolean>>({ centres: true, shelters: true, routes: true });
  const [fitNonce, setFitNonce] = useState(0);
  const [focus, setFocus] = useState<LatLng | null>(null);

  // Arriving from the 3D village with a place selected: centre on it.
  useEffect(() => {
    const current = useVillageStore.getState().selectedEntity;
    if (!current || (current.kind !== "centre" && current.kind !== "shelter")) return;
    const place =
      current.kind === "centre"
        ? useVillageStore.getState().centres.find((c) => c.id === current.id)
        : useVillageStore.getState().shelters.find((s) => s.id === current.id);
    if (place?.geo) setFocus({ ...place.geo });
  }, []);

  const select = (o: Pick<EntityOption, "kind" | "id" | "geo">) => {
    // The map never moves the 3D camera; the village frames it when opened.
    selectEntity({ kind: o.kind, id: o.id }, { focus: false });
    if (o.geo) setFocus({ ...o.geo });
  };

  const located = options.filter((o) => o.geo && (o.kind === "centre" ? filters.centres : filters.shelters));
  const missing = options.filter((o) => (o.kind === "centre" || o.kind === "shelter") && !o.geo);
  const noneLocated = centres.every((c) => !c.geo) && shelters.every((s) => !s.geo);

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2.5">
        <h1 className="text-[15px] font-extrabold text-ink">Live map</h1>
        <ViewSwitch current="map" />
        <EntitySearch options={options} onSelect={select} className="order-last w-full sm:order-none sm:w-72" />
        <button
          type="button"
          onClick={() => setFitNonce((n) => n + 1)}
          className="tap ml-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[12.5px] font-semibold text-ink hover:bg-sunken"
        >
          <LocateFixed className="size-3.5" aria-hidden /> Fit all locations
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* List: the accessible alternative to the map, and its filter. */}
        <aside
          aria-label="Locations"
          className="flex max-h-[38vh] shrink-0 flex-col border-line bg-surface md:max-h-none md:w-[280px] md:border-r max-md:border-b"
        >
          <fieldset className="border-b border-line px-4 py-2.5">
            <legend className="sr-only">Show on the map</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                <label key={f} className="tap inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={filters[f]}
                    onChange={() => setFilters((v) => ({ ...v, [f]: !v[f] }))}
                    className="size-3.5 accent-[var(--route)]"
                  />
                  {FILTER_LABEL[f]}
                </label>
              ))}
            </div>
          </fieldset>
          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            {located.length === 0 && (
              <li className="px-4 py-3 text-[12.5px] text-ink-3">Nothing to show with these filters.</li>
            )}
            {located.map((o) => {
              const active = sameEntity(selected, { kind: o.kind, id: o.id });
              const shelter = o.kind === "shelter" ? shelters.find((s) => s.id === o.id) : null;
              return (
                <li key={`${o.kind}:${o.id}`}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => select(o)}
                    className={cn(
                      "tap flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2 text-left hover:bg-sunken",
                      active && "bg-route-soft",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-ink">{o.label}</span>
                      <span className="block truncate text-[11.5px] text-ink-3">
                        {o.group === "Shelters" ? "Shelter" : "Collection centre"} · {o.detail}
                      </span>
                    </span>
                    {shelter && (
                      <StatusText tone={URGENCY_TONE[shelterUrgency(shelter)].tone}>
                        {URGENCY_TONE[shelterUrgency(shelter)].label}
                      </StatusText>
                    )}
                  </button>
                </li>
              );
            })}
            {missing.length > 0 && (
              <li className="border-t border-line px-4 py-2 text-[11.5px] text-hold">
                Not on the map (no location on record): {missing.map((m) => m.label).join(", ")}
              </li>
            )}
          </ul>
          <p className="border-t border-line px-4 py-2 text-[11px] leading-snug text-ink-3">
            Sample locations in Delhi for the demo dataset. Volunteers appear only with consent; none have shared a
            location.
          </p>
        </aside>

        <div className="ops-map relative min-h-[320px] min-w-0 flex-1" data-app-chrome>
          {noneLocated ? (
            <div className="grid h-full place-items-center p-6 text-center text-[13px] text-ink-3">
              No centre or shelter has a location on record yet.
            </div>
          ) : client ? (
            <Suspense
              fallback={<div className="grid h-full place-items-center text-[12.5px] text-ink-3">Loading the map…</div>}
            >
              <GeoMap
                centres={centres}
                shelters={shelters}
                show={filters}
                selected={selected}
                onSelect={(e) => select({ ...e, geo: null })}
                route={trip.route}
                fitNonce={fitNonce}
                focus={focus}
              />
            </Suspense>
          ) : (
            <div className="grid h-full place-items-center text-[12.5px] text-ink-3">Loading the map…</div>
          )}
        </div>

        <aside
          aria-label="Selection details"
          aria-live="polite"
          className="shrink-0 overflow-y-auto border-line bg-surface px-4 py-3 md:w-[300px] md:border-l max-md:border-t"
        >
          <Details selected={selected} trip={trip} />
        </aside>
      </div>
    </div>
  );
}
