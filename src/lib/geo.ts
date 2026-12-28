/**
 * Map helpers (pure, tested with node --test): shop markers, bounds, directions links in the
 * phone's own maps app, and the web's geocoding responses.
 *
 *   GET /api/geo/geocode?q=        → { success, results: [{ label, lat, lng, address: { street, city, state, zipCode } }] }
 *   GET /api/geo/reverse-geocode?lat&lng → { success, result | null }
 */
import { formatRupees } from './checkout.ts';

export type LatLng = { lat: number; lng: number };
/** [west, south, east, north], the order MapLibre's LngLatBounds uses. */
export type Bounds = [number, number, number, number];

export const MAP_STYLE = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;
export const MAP_ATTRIBUTION = '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';
export const MAP_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
/** India, when there is nothing to centre on. */
export const DEFAULT_CENTER: LatLng = { lat: 22.5, lng: 79 };

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/** A GeoJSON point ({ coordinates: [lng, lat] }) as lat/lng, or null when it is missing or invalid. */
export function pointToLatLng(location: { coordinates?: unknown } | null | undefined): LatLng | null {
  const c = location?.coordinates;
  if (!Array.isArray(c) || c.length < 2) return null;
  const [lng, lat] = c;
  return isValidLatLng(lat, lng) ? { lat: lat as number, lng: lng as number } : null;
}

export function formatDistance(km?: number): string | undefined {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return undefined;
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

/** Lowest per-page price ("from ₹2"), from GET /api/partners/nearby pricingSummary. */
export function fromPrice(p?: { bwPage: number | null; colorPage: number | null } | null): string | undefined {
  const prices = [p?.bwPage, p?.colorPage].filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0);
  return prices.length ? `from ${formatRupees(Math.min(...prices))}` : undefined;
}

export type ShopLike = {
  shopId: string;
  code: string;
  name: string;
  location?: { coordinates?: unknown } | null;
  distance?: number;
  address?: { street?: string; city?: string };
  pricingSummary?: { bwPage: number | null; colorPage: number | null; binding: number | null };
};

export type ShopMarker = { id: string; code: string; name: string; lat: number; lng: number; distance?: string; price?: string; address?: string };

/** Shops with a usable position become markers; the rest stay list-only. */
export function shopMarkers(shops: readonly ShopLike[]): ShopMarker[] {
  const out: ShopMarker[] = [];
  const seen = new Set<string>();
  for (const s of shops) {
    const at = pointToLatLng(s.location);
    if (!at || !s.code || seen.has(s.shopId)) continue;
    seen.add(s.shopId);
    out.push({
      id: s.shopId,
      code: s.code,
      name: s.name,
      lat: at.lat,
      lng: at.lng,
      distance: formatDistance(s.distance),
      price: fromPrice(s.pricingSummary),
      address: [s.address?.street, s.address?.city].filter(Boolean).join(', ') || undefined,
    });
  }
  return out;
}

/**
 * Bounds around the points with a margin (5 %, at least ~110 m), or null for fewer than two
 * points (the map then centres on the one point).
 */
export function boundsOf(points: readonly LatLng[]): Bounds | null {
  const valid = points.filter((p) => isValidLatLng(p.lat, p.lng));
  if (valid.length < 2) return null;
  let west = valid[0].lng;
  let east = west;
  let south = valid[0].lat;
  let north = south;
  for (const p of valid) {
    west = Math.min(west, p.lng);
    east = Math.max(east, p.lng);
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
  }
  const padLng = Math.max(0.001, (east - west) * 0.05);
  const padLat = Math.max(0.001, (north - south) * 0.05);
  return [west - padLng, Math.max(-90, south - padLat), east + padLng, Math.min(90, north + padLat)];
}

/**
 * Directions in the phone's maps app, no API key: geo: on Android (the user's default maps app),
 * Apple Maps on iOS. `fallback` opens in a browser when no app takes the first link.
 */
export function directionsUrl(platform: string, to: LatLng, label?: string): { url: string; fallback: string } {
  const ll = `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`;
  const name = (label ?? '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const fallback = `https://www.openstreetmap.org/directions?to=${encodeURIComponent(ll)}#map=17/${to.lat.toFixed(6)}/${to.lng.toFixed(6)}`;
  if (platform === 'android') return { url: `geo:${ll}?q=${encodeURIComponent(name ? `${ll}(${name})` : ll)}`, fallback };
  // q would be treated as a search typed into Maps, so only the destination coordinates are sent
  return { url: `https://maps.apple.com/?daddr=${encodeURIComponent(ll)}`, fallback };
}

export type GeoAddress = { street: string; city: string; state: string; zipCode: string };
export type GeoResult = { label: string; lat: number; lng: number; address: GeoAddress };

const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseGeoResult(raw: unknown): GeoResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (typeof r.lat !== 'number' && typeof r.lat !== 'string') return null;
  if (!isValidLatLng(lat, lng)) return null;
  const a = (r.address && typeof r.address === 'object' ? r.address : {}) as Record<string, unknown>;
  const address: GeoAddress = { street: text(a.street), city: text(a.city, 80), state: text(a.state, 80), zipCode: text(a.zipCode, 10).replace(/\D/g, '').slice(0, 6) };
  const label = text(r.label, 300) || [address.street, address.city, address.state].filter(Boolean).join(', ');
  return { label, lat, lng, address };
}

/** GET /api/geo/geocode → results (invalid entries dropped). Throws with the server's message on failure. */
export function parseGeocode(res: { ok: boolean; status: number; data: any }): GeoResult[] {
  if (!res.ok || res.data?.success === false) throw new Error(typeof res.data?.error === 'string' ? res.data.error : 'Could not search for that address');
  const list = Array.isArray(res.data?.results) ? res.data.results : [];
  return list.map(parseGeoResult).filter((r: GeoResult | null): r is GeoResult => r !== null).slice(0, 10);
}

/** GET /api/geo/reverse-geocode → the address at the pin, or null when there is none. */
export function parseReverseGeocode(res: { ok: boolean; status: number; data: any }): GeoResult | null {
  if (!res.ok || res.data?.success === false) throw new Error(typeof res.data?.error === 'string' ? res.data.error : 'Could not look up that place');
  return parseGeoResult(res.data?.result);
}

export function geocodePath(q: string): string | null {
  const query = q.trim().replace(/\s+/g, ' ').slice(0, 200);
  return query.length >= 3 ? `/api/geo/geocode?q=${encodeURIComponent(query)}` : null;
}

export function reverseGeocodePath(at: LatLng): string {
  return `/api/geo/reverse-geocode?lat=${at.lat.toFixed(6)}&lng=${at.lng.toFixed(6)}`;
}
