import {
  INVENTORY_ITEM_FOR_SUPPLY,
  SUPPLY_ITEMS,
  computeSupplyGap,
  detectColdWave,
  forecastFreshness,
  supplyItemFor,
  upcomingNights,
  zeroCounts,
  type CentreStockInput,
  type ColdWaveResult,
  type InboundAllocation,
  type ItemCounts,
  type NightForecast,
  type SupplyGap,
} from "@blanketrun/domain";
import { useMemo, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";

import { inboundByShelter } from "@/store/operations";
import { useVillageStore } from "@/store/village-store";

import type { DonationCentre } from "@/types/domain";

/** Minute-resolution clock for selectors: 0 on the server, then the time, refreshed every minute. */
let minuteNow = 0;
const clockListeners = new Set<() => void>();
let clockTimer: number | undefined;
function subscribeClock(cb: () => void) {
  clockListeners.add(cb);
  if (clockTimer === undefined) {
    minuteNow = Date.now();
    clockTimer = window.setInterval(() => {
      minuteNow = Date.now();
      for (const l of clockListeners) l();
    }, 60_000);
  }
  return () => {
    clockListeners.delete(cb);
    if (clockListeners.size === 0) {
      window.clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}
export function useMinuteClock() {
  return useSyncExternalStore(
    subscribeClock,
    () => minuteNow || (minuteNow = Date.now()),
    () => 0,
  );
}

/** Centre stock in engine supply items (blankets and jackets). */
export function centreStock(centres: DonationCentre[]): CentreStockInput[] {
  return centres.map((c) => {
    const available = zeroCounts();
    const held = zeroCounts();
    for (const item of SUPPLY_ITEMS) {
      const inv = c.inventory.find((i) => i.itemType === INVENTORY_ITEM_FOR_SUPPLY[item]);
      available[item] = inv?.availableQty ?? 0;
      held[item] = inv?.reservedQty ?? 0;
    }
    return { centreId: c.id, available, held };
  });
}

export function totalAvailable(centres: DonationCentre[]): ItemCounts {
  const out = zeroCounts();
  for (const c of centreStock(centres)) for (const item of SUPPLY_ITEMS) out[item] += c.available[item];
  return out;
}

/** Global demand against supply, from the shared domain function. */
export function useSupplyGap(): SupplyGap | null {
  const { needs, centres, reservations, status } = useVillageStore(
    useShallow((s) => ({ needs: s.needs, centres: s.centres, reservations: s.reservations, status: s.opsStatus })),
  );
  return useMemo(() => {
    if (status !== "ready") return null;
    const inbound: InboundAllocation[] = [];
    for (const r of reservations) {
      const item = supplyItemFor(r.item);
      if (!item || (r.status !== "HELD" && r.status !== "COLLECTED")) continue;
      inbound.push({ shelterId: r.shelterId, item, quantity: r.quantity });
    }
    return computeSupplyGap(Object.values(needs), centreStock(centres), inbound);
  }, [needs, centres, reservations, status]);
}

export interface TonightForecast {
  minC: number;
  coldestShelterId: string;
  nights: Record<string, NightForecast[]>;
  retrievedAt: string;
  source: "open-meteo" | "sample";
  freshness: "FRESH" | "STALE" | "EXPIRED";
  snowfallCm: number;
}

/** Tonight across all shelters: the coldest forecast minimum and where. */
export function useTonight(): TonightForecast | null {
  const forecasts = useVillageStore((s) => s.forecasts);
  const now = useMinuteClock();
  return useMemo(() => {
    let best: TonightForecast | null = null;
    const nights: Record<string, NightForecast[]> = {};
    let snowfall = 0;
    for (const [shelterId, snap] of Object.entries(forecasts)) {
      const n = upcomingNights(snap, now);
      nights[shelterId] = n;
      const t = n[0];
      if (!t || t.minTemperatureC === null) continue;
      snowfall = Math.max(snowfall, t.snowfallCm);
      if (!best || t.minTemperatureC < best.minC) {
        best = {
          minC: t.minTemperatureC,
          coldestShelterId: shelterId,
          nights,
          retrievedAt: snap.retrievedAt,
          source: snap.source,
          freshness: forecastFreshness(snap.retrievedAt, now).freshness,
          snowfallCm: 0,
        };
      }
    }
    return best ? { ...best, nights, snowfallCm: snowfall } : null;
  }, [forecasts, now]);
}

/** Cold-wave campaign check over the next 72 hours. */
export function useColdWave(): ColdWaveResult | null {
  const { shelters, forecasts, reservations, centres } = useVillageStore(
    useShallow((s) => ({
      shelters: s.shelters,
      forecasts: s.forecasts,
      reservations: s.reservations,
      centres: s.centres,
    })),
  );
  const now = useMinuteClock();
  return useMemo(() => {
    const inbound = inboundByShelter(reservations);
    const inputs = shelters.flatMap((s) => {
      const snap = forecasts[s.id];
      if (!snap) return [];
      return [
        {
          shelterId: s.id,
          occupancy: s.occupancy,
          existing: s.stock,
          inbound: inbound[s.id],
          utcOffsetSeconds: snap.utcOffsetSeconds,
          nights: upcomingNights(snap, now),
          retrievedAt: snap.retrievedAt,
          freshness: forecastFreshness(snap.retrievedAt, now).freshness,
        },
      ];
    });
    if (inputs.length === 0) return null;
    return detectColdWave(inputs, totalAvailable(centres), now);
  }, [shelters, forecasts, reservations, centres, now]);
}
