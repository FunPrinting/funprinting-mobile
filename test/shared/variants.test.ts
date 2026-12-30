/**
 * Both store apps resolve from app.config.ts with the right identity, router root, plugins and permissions.
 * Runs the real Expo CLI (`npx expo config --type public --json`) once per APP_VARIANT.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));

type Plugin = string | [string, Record<string, unknown>];
type Config = {
  name: string;
  slug: string;
  scheme: string;
  version: string;
  plugins: Plugin[];
  extra?: { appVariant?: string; googleWebClientId?: string };
  runtimeVersion?: unknown;
  updates?: { url?: string; enabled?: boolean; checkAutomatically?: string; fallbackToCacheTimeout?: number; codeSigningCertificate?: string };
  ios: { bundleIdentifier: string; infoPlist?: Record<string, unknown>; associatedDomains?: string[] };
  android: { package: string; versionCode: number; permissions?: string[]; blockedPermissions?: string[]; intentFilters?: unknown[] };
};

async function resolve(variant: 'customer' | 'partner'): Promise<Config> {
  const { stdout } = await run('npx', ['expo', 'config', '--type', 'public', '--json'], {
    cwd: root,
    env: { ...process.env, APP_VARIANT: variant, EXPO_NO_TELEMETRY: '1' },
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(stdout) as Config;
}

const configs = Promise.all([resolve('customer'), resolve('partner')]);
const pluginNames = (c: Config) => c.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
const pluginOptions = (c: Config, name: string) => {
  const p = c.plugins.find((x) => Array.isArray(x) && x[0] === name);
  return Array.isArray(p) ? p[1] : undefined;
};
const permissions = (c: Config) => (c.android.permissions ?? []).map((p) => p.replace(/^android\.permission\./, ''));

test('customer: identity and router root', { timeout: 120_000 }, async () => {
  const [c] = await configs;
  assert.equal(c.name, 'FunPrinting');
  assert.equal(c.slug, 'funprinting-customer');
  assert.equal(c.scheme, 'funprinting');
  assert.equal(c.android.package, 'com.funprinting.customer');
  assert.equal(c.ios.bundleIdentifier, 'com.funprinting.customer');
  assert.equal(c.extra?.appVariant, 'customer');
  assert.deepEqual(pluginOptions(c, 'expo-router'), { root: 'src/customer/app' });
  assert.deepEqual(c.ios.associatedDomains, ['applinks:funprintingstore.vercel.app']);
  assert.equal(c.android.intentFilters?.length, 1);
});

test('customer: camera and photos, installs its own APK updates, no printer permissions, printer-discovery not linked', { timeout: 120_000 }, async () => {
  const [c] = await configs;
  const names = pluginNames(c);
  for (const p of ['expo-camera', 'expo-image-picker', 'expo-location', 'expo-notifications', '@maplibre/maplibre-react-native'])
    assert.ok(names.includes(p), `missing plugin ${p}`);
  assert.ok(!names.includes('expo-build-properties'), 'customer must not allow cleartext traffic');
  assert.deepEqual(pluginOptions(c, './plugins/withAutolinkingExclude'), { exclude: ['printer-discovery'] });
  const perms = permissions(c);
  for (const p of ['FOREGROUND_SERVICE', 'CHANGE_WIFI_MULTICAST_STATE', 'RECORD_AUDIO'])
    assert.ok(!perms.includes(p), `customer must not ask for ${p}`);
  assert.ok(perms.includes('REQUEST_INSTALL_PACKAGES'), 'customer installs its own APK updates');
  assert.ok(perms.includes('CAMERA'));
  assert.deepEqual(c.android.blockedPermissions, ['android.permission.RECORD_AUDIO']);
  assert.equal(c.ios.infoPlist?.NSLocalNetworkUsageDescription, undefined);
});

test('partner: identity and router root', { timeout: 120_000 }, async () => {
  const [, p] = await configs;
  assert.equal(p.name, 'FunPrinting Partner');
  assert.equal(p.slug, 'partner-mobile');
  assert.equal(p.scheme, 'funprintingpartner');
  assert.equal(p.android.package, 'com.funprinting.partner');
  assert.equal(p.ios.bundleIdentifier, 'com.funprinting.partner');
  assert.equal(p.extra?.appVariant, 'partner');
  assert.deepEqual(pluginOptions(p, 'expo-router'), { root: 'src/partner/app' });
});

test('partner: local network printing, foreground service and APK updates; links printer-discovery', { timeout: 120_000 }, async () => {
  const [, p] = await configs;
  const names = pluginNames(p);
  assert.ok(!names.includes('./plugins/withAutolinkingExclude'), 'partner must link printer-discovery');
  assert.ok(!names.includes('expo-camera'));
  assert.deepEqual(pluginOptions(p, 'expo-build-properties'), { android: { usesCleartextTraffic: true } });
  const perms = permissions(p);
  for (const x of ['REQUEST_INSTALL_PACKAGES', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'FOREGROUND_SERVICE_DATA_SYNC', 'WAKE_LOCK', 'POST_NOTIFICATIONS'])
    assert.ok(perms.includes(x), `partner needs ${x}`);
  assert.ok(!perms.includes('CAMERA'));
  assert.deepEqual(p.ios.infoPlist?.NSBonjourServices, ['_ipp._tcp', '_ipps._tcp']);
  assert.ok(p.ios.infoPlist?.NSLocalNetworkUsageDescription);
});

test('both apps share one version', { timeout: 120_000 }, async () => {
  const [c, p] = await configs;
  assert.equal(c.version, p.version);
  assert.equal(c.android.versionCode, p.android.versionCode);
});

test('both apps get OTA updates from their own manifest URL, runtime = native fingerprint', { timeout: 120_000 }, async () => {
  const [c, p] = await configs;
  for (const [cfg, app] of [[c, 'customer'], [p, 'partner']] as const) {
    assert.deepEqual(cfg.runtimeVersion, { policy: 'fingerprint' });
    assert.equal(cfg.updates?.url, `https://funprintingstore.vercel.app/api/ota/manifest?app=${app}`);
    assert.equal(cfg.updates?.enabled, true);
    assert.equal(cfg.updates?.checkAutomatically, 'ON_LOAD');
    assert.equal(cfg.updates?.fallbackToCacheTimeout, 0);
  }
});

test('both apps carry the web OAuth client id for native Google sign-in', { timeout: 120_000 }, async () => {
  const [c, p] = await configs;
  const expected = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || '200965617243-a0b1g7ocf607o2tg1p7uq6bt8k0flfs5.apps.googleusercontent.com';
  assert.equal(c.extra?.googleWebClientId, expected);
  assert.equal(p.extra?.googleWebClientId, expected);
});
test('version and versionCode come from APP_VERSION / APP_VERSION_CODE', { timeout: 120_000 }, async () => {
  const { stdout } = await run('npx', ['expo', 'config', '--type', 'public', '--json'], {
    cwd: root,
    env: { ...process.env, APP_VARIANT: 'partner', APP_VERSION: '2.0.57', APP_VERSION_CODE: '200057', EXPO_NO_TELEMETRY: '1' },
    maxBuffer: 10 * 1024 * 1024,
  });
  const cfg = JSON.parse(stdout) as Config;
  assert.equal(cfg.version, '2.0.57');
  assert.equal(cfg.android.versionCode, 200057);
});
