import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geocodePath, makeGeoApi, parseGeocodeResponse, parseReverseResponse, reverseGeocodePath } from '../../src/shared/maps/geocode.ts';
import type { ApiCall } from '../../src/partner/lib/partnerApi.ts';

test('geocodePath trims, collapses spaces and encodes the query', () => {
  assert.equal(geocodePath('  MG Road,  Bengaluru '), '/api/geo/geocode?q=MG%20Road%2C%20Bengaluru');
  assert.equal(geocodePath('Café & Co #2/3?x=1'), '/api/geo/geocode?q=Caf%C3%A9%20%26%20Co%20%232%2F3%3Fx%3D1');
  assert.equal(geocodePath('x'), null);
  assert.equal(geocodePath('   '), null);
  assert.equal(decodeURIComponent(geocodePath('a'.repeat(500))!.split('q=')[1]).length, 200);
});

test('reverseGeocodePath formats coordinates and rejects bad ones', () => {
  assert.equal(reverseGeocodePath(28.6139, 77.209), '/api/geo/reverse-geocode?lat=28.613900&lng=77.209000');
  assert.equal(reverseGeocodePath(-33.1234567, -70.7654321), '/api/geo/reverse-geocode?lat=-33.123457&lng=-70.765432');
  assert.equal(reverseGeocodePath(NaN, 1), null);
  assert.equal(reverseGeocodePath(91, 1), null);
  assert.equal(reverseGeocodePath(1, 181), null);
});

test('parseGeocodeResponse keeps valid results and cleans addresses', () => {
  const data = {
    success: true,
    results: [
      { label: ' Connaught Place, New Delhi ', lat: 28.6315, lng: 77.2167, address: { street: 'Connaught Place', city: 'New Delhi', state: 'Delhi', zipCode: '110001', extra: 'x' } },
      { label: 'String coords', lat: '12.9716', lng: '77.5946', address: { city: '  Bengaluru ', street: '' } },
      { label: 'Bad', lat: 'abc', lng: 1 },
      { label: 'Out of range', lat: 100, lng: 1 },
      null,
      { lat: 1, lng: 2 },
    ],
  };
  assert.deepEqual(parseGeocodeResponse(data), [
    { label: 'Connaught Place, New Delhi', lat: 28.6315, lng: 77.2167, address: { street: 'Connaught Place', city: 'New Delhi', state: 'Delhi', zipCode: '110001' } },
    { label: 'String coords', lat: 12.9716, lng: 77.5946, address: { city: 'Bengaluru' } },
    { label: '1.00000, 2.00000', lat: 1, lng: 2, address: {} },
  ]);
  assert.deepEqual(parseGeocodeResponse({ success: false, results: [{ label: 'x', lat: 1, lng: 1 }] }), []);
  assert.deepEqual(parseGeocodeResponse({ success: true }), []);
  assert.deepEqual(parseGeocodeResponse(null), []);
});

test('parseReverseResponse handles a result, null and failures', () => {
  assert.deepEqual(parseReverseResponse({ success: true, result: { label: 'Here', lat: 1.5, lng: 2.5, address: { city: 'X' } } }), {
    label: 'Here',
    lat: 1.5,
    lng: 2.5,
    address: { city: 'X' },
  });
  assert.equal(parseReverseResponse({ success: true, result: null }), null);
  assert.equal(parseReverseResponse({ success: false, result: { label: 'x', lat: 1, lng: 1 } }), null);
  assert.equal(parseReverseResponse(undefined), null);
});

test('makeGeoApi calls the web API and maps errors', async () => {
  const paths: string[] = [];
  let reply: { ok: boolean; status: number; data: any } | Error = { ok: true, status: 200, data: { success: true, results: [{ label: 'A', lat: 1, lng: 2 }] } };
  const call: ApiCall = async (path) => {
    paths.push(path);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const geo = makeGeoApi(call);
  assert.deepEqual(await geo.search('main st'), { ok: true, results: [{ label: 'A', lat: 1, lng: 2, address: {} }] });
  assert.equal(paths[0], '/api/geo/geocode?q=main%20st');
  // Too short: no request
  assert.deepEqual(await geo.search(' a '), { ok: true, results: [] });
  assert.equal(paths.length, 1);
  reply = { ok: false, status: 429, data: {} };
  assert.deepEqual(await geo.search('main st'), { ok: false, error: 'Too many searches. Wait a moment and try again.' });
  reply = new Error('Network request failed');
  assert.equal((await geo.search('main st')).ok, false);
  assert.equal(await geo.reverse(1, 2), null);
  reply = { ok: true, status: 200, data: { success: true, result: { label: 'R', lat: 1, lng: 2 } } };
  assert.deepEqual(await geo.reverse(1, 2), { label: 'R', lat: 1, lng: 2, address: {} });
  assert.equal(paths[paths.length - 1], '/api/geo/reverse-geocode?lat=1.000000&lng=2.000000');
  assert.equal(await geo.reverse(NaN, 2), null);
});
