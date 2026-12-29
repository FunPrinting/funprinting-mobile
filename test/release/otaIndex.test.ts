/**
 * scripts/lib/ota.mjs: the update manifest, update.json and index.json exactly as FunPrinting-Web docs/OTA.md
 * describes them, plus the APK-vs-OTA plan.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import {
  APPS,
  KEEP_PER_APP,
  addUpdates,
  appVersion,
  assetUrl,
  buildManifest,
  emptyIndex,
  latestApkRelease,
  manifestAsset,
  otaTag,
  planReleases,
  releaseTag,
  rollbackUpdate,
  signManifest,
  updateRecord,
  versionCode,
} from '../../scripts/lib/ota.mjs';

const RT = 'a'.repeat(40);

function record(app: string, id: string, createdAt: string) {
  const manifest = buildManifest({ id, createdAt, runtimeVersion: RT, app, launchAsset: {}, assets: [], expoClient: { name: 'x' } });
  return updateRecord({ app, runtimeVersion: RT, tag: otaTag(app, 1), manifest, signature: null });
}

test('names, tags and versions follow the release contract', () => {
  assert.equal(APPS.customer.apk, 'FunPrinting.apk');
  assert.equal(APPS.partner.apk, 'FunPrintingPartner.apk');
  assert.equal(APPS.customer.runtimeFile, 'runtime-customer.txt');
  assert.equal(APPS.partner.runtimeFile, 'runtime-partner.txt');
  assert.equal(releaseTag(57), 'v2.0.57');
  assert.equal(appVersion(57), '2.0.57');
  assert.equal(versionCode(57), 200057);
  assert.equal(otaTag('partner', 57), 'ota-partner-57');
  assert.equal(
    assetUrl('ota-customer-57', 'bundle-abc.hbc'),
    'https://github.com/FunPrinting/funprinting-mobile/releases/download/ota-customer-57/bundle-abc.hbc'
  );
});

test('manifest assets: launch bundle as bundle-<md5>.hbc, others <md5>.<ext>, sha256 base64url hash', () => {
  const buf = Buffer.from('hello');
  const launch = manifestAsset(buf, '', 'ota-customer-1', true);
  assert.equal(launch.file, 'bundle-5d41402abc4b2a76b9719d911017c592.hbc');
  assert.deepEqual(launch.entry, {
    hash: 'LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ',
    key: '5d41402abc4b2a76b9719d911017c592',
    contentType: 'application/javascript',
    url: 'https://github.com/FunPrinting/funprinting-mobile/releases/download/ota-customer-1/bundle-5d41402abc4b2a76b9719d911017c592.hbc',
  });
  const png = manifestAsset(buf, 'png', 'ota-customer-1');
  assert.equal(png.file, '5d41402abc4b2a76b9719d911017c592.png');
  assert.equal(png.entry.contentType, 'image/png');
  assert.equal(png.entry.fileExtension, '.png');
  assert.equal(manifestAsset(buf, 'xyz', 't').entry.contentType, 'application/octet-stream');
});

test('update.json: the fields the server requires, manifest as one string with the Expo Updates v1 shape', () => {
  const r = record('customer', '3f0c6c1e-0000-4000-8000-000000000001', '2026-03-01T10:00:00.000Z');
  for (const k of ['id', 'app', 'platform', 'runtimeVersion', 'createdAt', 'manifest']) assert.equal(typeof (r as any)[k], 'string', k);
  assert.equal(r.platform, 'android');
  assert.equal(r.releaseTag, 'ota-customer-1');
  assert.equal(r.signature, null);
  const m = JSON.parse(r.manifest);
  assert.deepEqual(Object.keys(m), ['id', 'createdAt', 'runtimeVersion', 'launchAsset', 'assets', 'metadata', 'extra']);
  assert.equal(m.id, r.id);
  assert.equal(m.createdAt, r.createdAt);
  assert.equal(m.runtimeVersion, r.runtimeVersion);
  assert.deepEqual(m.metadata, { app: 'customer' });
  assert.deepEqual(m.extra, { expoClient: { name: 'x' } });
});

test('signature: RSA-SHA256 over the exact manifest string; none without a key', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const body = record('partner', 'id-1', '2026-03-01T10:00:00.000Z').manifest;
  const sig = signManifest(body, pem);
  assert.ok(sig);
  assert.ok(createVerify('RSA-SHA256').update(body, 'utf8').verify(publicKey, sig, 'base64'));
  assert.equal(signManifest(body, undefined), null);
});

test('index add: version 1, newest first, enabled, replaces a re-added id, keeps 15 per app', () => {
  let index = emptyIndex();
  for (let i = 0; i < KEEP_PER_APP + 3; i++) {
    const t = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
    index = addUpdates(index, [record('customer', `c-${i}`, t), record('partner', `p-${i}`, t)], '2026-02-01T00:00:00.000Z');
  }
  assert.equal(index.version, 1);
  assert.equal(index.updatedAt, '2026-02-01T00:00:00.000Z');
  assert.equal(index.updates.filter((u) => u.app === 'customer').length, KEEP_PER_APP);
  assert.equal(index.updates.filter((u) => u.app === 'partner').length, KEEP_PER_APP);
  assert.equal(index.updates[0].id.endsWith(`-${KEEP_PER_APP + 2}`), true);
  assert.ok(index.updates.every((u) => u.disabled === false));
  const again = addUpdates(index, [record('customer', `c-${KEEP_PER_APP + 2}`, '2026-01-02T00:00:00.000Z')]);
  assert.equal(again.updates.filter((u) => u.id === `c-${KEEP_PER_APP + 2}`).length, 1);
});

test('rollback: "latest" disables the newest enabled update of that app only; by id (or 8+ char prefix)', () => {
  const ids = ['11111111-aaaa', '22222222-bbbb', '33333333-cccc'];
  let index = addUpdates(emptyIndex(), [
    record('customer', ids[0], '2026-01-01T00:00:00.000Z'),
    record('customer', ids[1], '2026-01-02T00:00:00.000Z'),
    record('partner', ids[2], '2026-01-03T00:00:00.000Z'),
  ]);
  const now = '2026-01-05T00:00:00.000Z';
  const r1 = rollbackUpdate(index, 'customer', 'latest', now);
  assert.equal(r1.update.id, ids[1]);
  assert.equal(r1.index.updates.find((u) => u.id === ids[1])?.disabledAt, now);
  assert.equal(r1.index.updates.find((u) => u.id === ids[2])?.disabled, false, 'partner untouched');
  index = r1.index;
  assert.equal(rollbackUpdate(index, 'customer', undefined, now).update.id, ids[0]);
  assert.equal(rollbackUpdate(index, 'customer', '11111111', now).update.id, ids[0]);
  assert.throws(() => rollbackUpdate(index, 'customer', ids[1], now), /already disabled/);
  assert.throws(() => rollbackUpdate(index, 'customer', ids[2], now), /No customer update/);
  assert.throws(() => rollbackUpdate(index, 'customer', '1111', now), /first 8/);
  assert.throws(() => rollbackUpdate(emptyIndex(), 'partner', 'latest', now), /No enabled update/);
});

test('latest APK release: newest full release with that app APK (drafts, prereleases, other app ignored)', () => {
  const rel = (tag: string, at: string, names: string[], extra: Record<string, boolean> = {}) => ({
    tag_name: tag,
    published_at: at,
    draft: false,
    prerelease: false,
    assets: names.map((name) => ({ name })),
    ...extra,
  });
  const releases = [
    rel('v2.0.3', '2026-01-03T00:00:00Z', ['FunPrinting.apk', 'runtime-customer.txt']),
    rel('ota-partner-4', '2026-01-04T00:00:00Z', ['FunPrintingPartner.apk'], { prerelease: true }),
    rel('v2.0.5', '2026-01-05T00:00:00Z', ['FunPrintingPartner.apk'], { draft: true }),
    rel('v2.0.1', '2026-01-01T00:00:00Z', ['FunPrinting.apk', 'FunPrintingPartner.apk']),
  ];
  assert.equal(latestApkRelease(releases, 'customer')?.tag_name, 'v2.0.3');
  assert.equal(latestApkRelease(releases, 'partner')?.tag_name, 'v2.0.1');
  assert.equal(latestApkRelease([], 'partner'), null);
});

test('plan: APK when the fingerprint differs or no APK exists; mode apk/ota force one kind', () => {
  const apps = [
    { app: 'customer', fingerprint: 'f1', released: 'f1\n' },
    { app: 'partner', fingerprint: 'f2', released: 'old' },
  ];
  assert.deepEqual(planReleases('auto', apps), { apk: ['partner'], ota: ['customer'], orphan: [] });
  assert.deepEqual(planReleases('auto', [{ app: 'customer', fingerprint: 'f', released: null }]), { apk: ['customer'], ota: [], orphan: [] });
  assert.deepEqual(planReleases('apk', apps), { apk: ['customer', 'partner'], ota: [], orphan: [] });
  assert.deepEqual(planReleases('ota', apps), { apk: [], ota: ['customer', 'partner'], orphan: ['partner'] });
});
