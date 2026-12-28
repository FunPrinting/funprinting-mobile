/**
 * Address search and reverse lookup through the FunPrinting web API (which calls the geocoder
 * server-side, so the app never talks to Nominatim directly). Pure, tested with node --test.
 *
 * - GET /api/geo/geocode?q=         { success, results: [{ label, lat, lng, address: { street, city, state, zipCode } }] }
 * - GET /api/geo/reverse-geocode?lat=&lng=  { success, result: { label, lat, lng, address } | null }
 */
import type { ApiCall } from './partnerApi.ts';

export type GeoAddress = { street?: string; city?: string; state?: string; zipCode?: string };
export type GeoResult = { label: string; lat: number; lng: number; address: GeoAddress };

const MAX_QUERY = 200;

export function geocodePath(query: string): string | null {
  const q = query.trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY);
  return q.length >= 2 ? `/api/geo/geocode?q=${encodeURIComponent(q)}` : null;
}

const validLat = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= -90 && n <= 90;
const validLng = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= -180 && n <= 180;

export function reverseGeocodePath(lat: number, lng: number): string | null {
  if (!validLat(lat) || !validLng(lng)) return null;
  return `/api/geo/reverse-geocode?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
}

function parseAddress(raw: unknown): GeoAddress {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: GeoAddress = {};
  for (const k of ['street', 'city', 'state', 'zipCode'] as const) {
    const v = a[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

export function parseGeoResult(raw: unknown): GeoResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = typeof r.lat === 'string' ? Number(r.lat) : r.lat;
  const lng = typeof r.lng === 'string' ? Number(r.lng) : r.lng;
  if (!validLat(lat) || !validLng(lng)) return null;
  const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim() : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return { label, lat, lng, address: parseAddress(r.address) };
}

export function parseGeocodeResponse(data: unknown): GeoResult[] {
  const d = data as { success?: unknown; results?: unknown } | null;
  if (!d || d.success === false || !Array.isArray(d.results)) return [];
  return d.results.map(parseGeoResult).filter((r): r is GeoResult => r !== null);
}

export function parseReverseResponse(data: unknown): GeoResult | null {
  const d = data as { success?: unknown; result?: unknown } | null;
  if (!d || d.success === false) return null;
  return parseGeoResult(d.result);
}

export type GeoSearch = { ok: true; results: GeoResult[] } | { ok: false; error: string };

export function makeGeoApi(call: ApiCall) {
  return {
    async search(query: string): Promise<GeoSearch> {
      const path = geocodePath(query);
      if (!path) return { ok: true, results: [] };
      try {
        const res = await call(path);
        if (!res.ok) return { ok: false, error: res.status === 429 ? 'Too many searches. Wait a moment and try again.' : `Search failed (${res.status})` };
        return { ok: true, results: parseGeocodeResponse(res.data) };
      } catch {
        return { ok: false, error: 'Check your internet connection and try again.' };
      }
    },
    async reverse(lat: number, lng: number): Promise<GeoResult | null> {
      const path = reverseGeocodePath(lat, lng);
      if (!path) return null;
      try {
        const res = await call(path);
        return res.ok ? parseReverseResponse(res.data) : null;
      } catch {
        return null;
      }
    },
  };
}
