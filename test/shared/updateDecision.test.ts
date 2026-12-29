/** src/shared/updates/decision.ts: /api/app/latest URL and how its answer becomes apk / ota / none. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APK_NAME, decide, isTrustedApkUrl, latestPath, sizeLabel, versionLabel } from '../../src/shared/updates/decision.ts';
import { isPaymentFlow } from '../../src/customer/lib/paymentFlow.ts';

const RT = 'b'.repeat(40);
const apk = {
  version: '2.0.57',
  url: 'https://github.com/FunPrinting/funprinting-mobile/releases/download/v2.0.57/FunPrinting.apk',
  runtimeVersion: RT,
  notes: 'notes',
  publishedAt: '2026-03-01T10:00:00Z',
  size: 52428800,
};
const answer = (action: string, extra: Record<string, unknown> = {}) => ({
  success: true,
  action,
  latestApk: apk,
  ota: { available: action === 'ota', updateId: action === 'ota' ? 'AAAA1111-0000-4000-8000-000000000000' : null },
  ...extra,
});

test('latest URL: app, platform android, runtime and version; empty values left out', () => {
  assert.equal(latestPath('partner', RT, '2.0.57'), `/api/app/latest?app=partner&platform=android&runtime=${RT}&version=2.0.57`);
  assert.equal(latestPath('customer', null, ''), '/api/app/latest?app=customer&platform=android');
  assert.equal(latestPath('customer', 'a b&c', undefined), '/api/app/latest?app=customer&platform=android&runtime=a+b%26c');
});

test('apk: returns the release with a trusted GitHub URL', () => {
  const d = decide(answer('apk'), null);
  assert.equal(d.kind, 'apk');
  assert.equal(d.kind === 'apk' && d.apk.version, '2.0.57');
  assert.equal(d.kind === 'apk' && d.apk.size, 52428800);
});

test('apk with a URL outside the FunPrinting GitHub releases is refused', () => {
  for (const url of [
    'https://evil.example/FunPrinting.apk',
    'http://github.com/FunPrinting/funprinting-mobile/releases/download/v1/FunPrinting.apk',
    'https://github.com/someone/funprinting-mobile/releases/download/v1/FunPrinting.apk',
    'https://github.com/FunPrinting/funprinting-mobile/releases/download/v1/FunPrinting.exe',
  ]) {
    assert.equal(isTrustedApkUrl(url), false, url);
    assert.equal(decide(answer('apk', { latestApk: { ...apk, url } }), null).kind, 'error', url);
  }
  assert.ok(isTrustedApkUrl('https://github.com/FunPrinting/partner-mobile/releases/download/v1.0.52/FunPrintingPartner.apk'), 'legacy repo');
  assert.equal(decide(answer('apk', { latestApk: null }), null).kind, 'error');
});

test('ota: new update id -> ota; the one already running (any case) -> none', () => {
  assert.deepEqual(decide(answer('ota'), null), { kind: 'ota', updateId: 'AAAA1111-0000-4000-8000-000000000000' });
  assert.deepEqual(decide(answer('ota'), 'aaaa1111-0000-4000-8000-000000000000'), { kind: 'none' });
  assert.deepEqual(decide(answer('ota', { ota: { available: true, updateId: null } }), null), { kind: 'none' });
});

test('none, server failure and junk', () => {
  assert.deepEqual(decide(answer('none'), null), { kind: 'none' });
  const down = decide({ success: false, action: 'none', latestApk: null, ota: { available: false, updateId: null }, reason: 'GitHub is down' }, null);
  assert.deepEqual(down, { kind: 'error', message: 'GitHub is down' });
  assert.equal(decide(null, null).kind, 'error');
  assert.equal(decide({ success: true, action: 'reboot' }, null).kind, 'error');
});

test('labels for Settings', () => {
  assert.equal(versionLabel('2.0.57', null, true), '2.0.57 · built in');
  assert.equal(versionLabel('2.0.57', '3f2a91c4-1111-2222-3333-444444444444', false), '2.0.57 · update 3f2a91c4');
  assert.equal(versionLabel('', 'x', true), 'unknown · built in');
  assert.equal(sizeLabel(52428800), '50 MB');
  assert.equal(sizeLabel(0), '');
  assert.equal(APK_NAME.customer, 'FunPrinting.apk');
  assert.equal(APK_NAME.partner, 'FunPrintingPartner.apk');
});

test('customer: no update restart during checkout or payment', () => {
  for (const p of ['/order/checkout', '/payment/abc123', '/Payment/X']) assert.ok(isPaymentFlow(p), p);
  for (const p of ['/', '/orders/1', '/order/documents', '/account', null]) assert.ok(!isPaymentFlow(p), String(p));
});
