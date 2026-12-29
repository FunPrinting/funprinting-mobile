import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPushRegistrar, isExpoPushToken, PUSH_TOKEN_PATH, registerRequest, unregisterRequest, type PushRequest, type Registered } from '../../src/customer/lib/pushRegistration.ts';

const TOKEN = 'ExponentPushToken[abc123XYZ]';

function setup(status = 200) {
  const sent: PushRequest[] = [];
  let stored: Registered | null = null;
  let t = 1_000;
  const reg = createPushRegistrar({
    send: async (req) => {
      sent.push(req);
      return { ok: status >= 200 && status < 300, status };
    },
    storage: { load: async () => stored, save: async (r) => void (stored = r) },
    platform: 'android',
    now: () => t,
  });
  return { reg, sent, stored: () => stored, advance: (ms: number) => (t += ms) };
}

test('request shapes', () => {
  assert.equal(PUSH_TOKEN_PATH, '/api/customer/push-token');
  assert.deepEqual(registerRequest(TOKEN, 'ios'), { path: '/api/customer/push-token', method: 'POST', body: { token: TOKEN, platform: 'ios' } });
  assert.deepEqual(unregisterRequest(TOKEN), { path: '/api/customer/push-token', method: 'DELETE', body: { token: TOKEN } });
});

test('token format', () => {
  assert.ok(isExpoPushToken(TOKEN));
  assert.ok(isExpoPushToken('ExpoPushToken[x]'));
  assert.ok(!isExpoPushToken('abc'));
  assert.ok(!isExpoPushToken('ExponentPushToken[]'));
  assert.ok(!isExpoPushToken(undefined));
});

test('registers once, again when the token or account changes, and weekly', async () => {
  const s = setup();
  assert.equal(await s.reg.register(TOKEN, 'u1'), true);
  assert.equal(await s.reg.register(TOKEN, 'u1'), true);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.sent[0], { path: PUSH_TOKEN_PATH, method: 'POST', body: { token: TOKEN, platform: 'android' } });
  await s.reg.register('ExponentPushToken[new]', 'u1');
  assert.equal(s.sent.length, 2);
  assert.equal(s.sent[1].body.token, 'ExponentPushToken[new]');
  await s.reg.register('ExponentPushToken[new]', 'u2');
  assert.equal(s.sent.length, 3);
  s.advance(8 * 24 * 3600_000);
  await s.reg.register('ExponentPushToken[new]', 'u2');
  assert.equal(s.sent.length, 4);
  await s.reg.register('ExponentPushToken[new]', 'u2', { force: true });
  assert.equal(s.sent.length, 5);
});

test('a failed registration is not remembered; bad tokens are not sent', async () => {
  const s = setup(500);
  assert.equal(await s.reg.register(TOKEN, 'u1'), false);
  assert.equal(s.stored(), null);
  assert.equal(await s.reg.register('nope', 'u1'), false);
  assert.equal(s.sent.length, 1);
});

test('unregister deletes the remembered token and forgets it, even offline', async () => {
  const s = setup();
  await s.reg.register(TOKEN, 'u1');
  await s.reg.unregister();
  assert.deepEqual(s.sent[1], { path: PUSH_TOKEN_PATH, method: 'DELETE', body: { token: TOKEN } });
  assert.equal(s.stored(), null);
  // Nothing remembered: nothing sent
  await s.reg.unregister();
  assert.equal(s.sent.length, 2);

  let stored: Registered | null = { token: TOKEN, userId: 'u1', at: 0 };
  const offline = createPushRegistrar({
    send: async () => {
      throw new TypeError('Network request failed');
    },
    storage: { load: async () => stored, save: async (r) => void (stored = r) },
    platform: 'ios',
  });
  await offline.unregister();
  assert.equal(stored, null);
});
