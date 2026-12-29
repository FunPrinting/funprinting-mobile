import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundsOf, directionsUrl, formatDistance, fromPrice, geocodePath, parseGeocode, parseReverseGeocode, pointToLatLng, reverseGeocodePath, shopMarkers } from '../../src/customer/lib/geo.ts';

const shop = (over: Record<string, unknown> = {}) => ({
  shopId: 's1',
  code: 'AB7K9Q',
  name: 'Campus Prints',
  location: { type: 'Point', coordinates: [77.5946, 12.9716] },
  distance: 0.42,
  address: { street: '1 MG Road', city: 'Bengaluru' },
  pricingSummary: { bwPage: 2, colorPage: 10, binding: 30 },
  ...over,
});

test('shops become markers with lat/lng from GeoJSON [lng, lat]', () => {
  const [m] = shopMarkers([shop()]);
  assert.deepEqual(m, { id: 's1', code: 'AB7K9Q', name: 'Campus Prints', lat: 12.9716, lng: 77.5946, distance: '420 m', price: 'from ₹2', address: '1 MG Road, Bengaluru' });
});

test('shops without a usable position or code are left out, duplicates once', () => {
  const ms = shopMarkers([
    shop(),
    shop({ shopId: 's1' }),
    shop({ shopId: 's2', location: null }),
    shop({ shopId: 's3', location: { coordinates: [0, 0] } }),
    shop({ shopId: 's4', location: { coordinates: [200, 10] } }),
    shop({ shopId: 's5', location: { coordinates: ['77', 12] } }),
    shop({ shopId: 's6', code: '' }),
    shop({ shopId: 's7', distance: undefined, pricingSummary: undefined, address: undefined, location: { coordinates: [77.6, 12.98] } }),
  ]);
  assert.deepEqual(ms.map((m) => m.id), ['s1', 's7']);
  assert.equal(ms[1].distance, undefined);
  assert.equal(ms[1].price, undefined);
  assert.equal(ms[1].address, undefined);
  assert.equal(pointToLatLng(undefined), null);
});

test('distance and price labels', () => {
  assert.equal(formatDistance(2.345), '2.3 km');
  assert.equal(formatDistance(0.05), '50 m');
  assert.equal(formatDistance(-1), undefined);
  assert.equal(fromPrice({ bwPage: null, colorPage: 8 }), 'from ₹8');
  assert.equal(fromPrice({ bwPage: 1.5, colorPage: 8 }), 'from ₹1.50');
  assert.equal(fromPrice({ bwPage: 0, colorPage: null }), undefined);
  assert.equal(fromPrice(null), undefined);
});

test('bounds cover every point with a margin', () => {
  assert.equal(boundsOf([]), null);
  assert.equal(boundsOf([{ lat: 12, lng: 77 }]), null);
  const b = boundsOf([
    { lat: 12, lng: 77 },
    { lat: 13, lng: 78 },
    { lat: NaN, lng: 0 },
  ])!;
  assert.equal(b.length, 4);
  const [w, s, e, n] = b;
  assert.ok(w < 77 && s < 12 && e > 78 && n > 13);
  assert.ok(Math.abs(w - 76.95) < 1e-9 && Math.abs(n - 13.05) < 1e-9);
  // Two points at the same place still get a visible area
  const [w2, , e2] = boundsOf([
    { lat: 12, lng: 77 },
    { lat: 12, lng: 77 },
  ])!;
  assert.ok(e2 - w2 >= 0.002 - 1e-12);
});

test('directions open the platform maps app', () => {
  const at = { lat: 12.9716, lng: 77.5946 };
  const a = directionsUrl('android', at, 'Campus (Prints)');
  assert.equal(a.url, `geo:12.971600,77.594600?q=${encodeURIComponent('12.971600,77.594600(Campus Prints)')}`);
  assert.equal(directionsUrl('android', at).url, `geo:12.971600,77.594600?q=${encodeURIComponent('12.971600,77.594600')}`);
  const i = directionsUrl('ios', at, 'Campus Prints');
  assert.equal(i.url, 'https://maps.apple.com/?daddr=12.971600%2C77.594600');
  assert.ok(i.fallback.startsWith('https://www.openstreetmap.org/directions?to=12.971600%2C77.594600'));
});

test('geocode responses are parsed and checked', () => {
  const results = parseGeocode({
    ok: true,
    status: 200,
    data: {
      success: true,
      results: [
        { label: 'MG Road, Bengaluru', lat: 12.97, lng: 77.6, address: { street: 'MG Road', city: 'Bengaluru', state: 'Karnataka', zipCode: '560 001' } },
        { label: 'No position', lat: null, lng: 77 },
        { label: 'Strings', lat: '12.5', lng: '77.5' },
        'junk',
      ],
    },
  });
  assert.equal(results.length, 2);
  assert.deepEqual(results[0], { label: 'MG Road, Bengaluru', lat: 12.97, lng: 77.6, address: { street: 'MG Road', city: 'Bengaluru', state: 'Karnataka', zipCode: '560001' } });
  assert.deepEqual(results[1].address, { street: '', city: '', state: '', zipCode: '' });
  assert.deepEqual(parseGeocode({ ok: true, status: 200, data: { success: true } }), []);
  assert.throws(() => parseGeocode({ ok: false, status: 429, data: { error: 'Too many searches' } }), /Too many searches/);
  assert.throws(() => parseGeocode({ ok: true, status: 200, data: { success: false } }), /Could not search/);
});

test('reverse geocode: one result or null', () => {
  const r = parseReverseGeocode({ ok: true, status: 200, data: { success: true, result: { lat: 12.97, lng: 77.6, address: { city: 'Bengaluru', street: 'MG Road' } } } });
  assert.equal(r?.label, 'MG Road, Bengaluru');
  assert.equal(parseReverseGeocode({ ok: true, status: 200, data: { success: true, result: null } }), null);
  assert.throws(() => parseReverseGeocode({ ok: false, status: 500, data: {} }));
});

test('geocode request paths', () => {
  assert.equal(geocodePath('  mg   road '), '/api/geo/geocode?q=mg%20road');
  assert.equal(geocodePath('ab'), null);
  assert.equal(reverseGeocodePath({ lat: 12.9716, lng: 77.5946 }), '/api/geo/reverse-geocode?lat=12.971600&lng=77.594600');
});
