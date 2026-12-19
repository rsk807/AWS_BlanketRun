export interface LatLng {
  lat: number;
  lng: number;
}

/** Accepts only finite WGS84 coordinates; (0, 0) is treated as "not set". */
export function isValidLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== "object") return false;
  const { lat, lng } = value as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return !(lat === 0 && lng === 0);
}

/** Great-circle distance in km. Used only as a labelled fallback when no road route exists. */
export function haversineKm(a: LatLng, b: LatLng) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Future location sharing. Nothing collects locations today: a volunteer's
 * position may only be stored after they opt in, for the duration of a shift,
 * and is never shown to the public.
 */
export interface LocationConsent {
  subjectId: string;
  grantedAt: string;
  expiresAt: string;
  scope: "shift";
}

export interface LocationUpdate {
  subjectId: string;
  position: LatLng;
  accuracyM: number;
  recordedAt: string;
  consent: LocationConsent;
}

export function isLocationUpdateUsable(update: LocationUpdate, nowMs: number, maxAgeMs = 2 * 60_000) {
  return (
    isValidLatLng(update.position) &&
    Date.parse(update.consent.expiresAt) > nowMs &&
    nowMs - Date.parse(update.recordedAt) <= maxAgeMs
  );
}
