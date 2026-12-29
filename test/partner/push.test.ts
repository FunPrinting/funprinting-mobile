import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostsOf, notificationTarget, parseNotificationData, safeNotificationPath, shouldPresentInForeground } from '../../src/partner/lib/notificationLinks.ts';
import { CHANNELS, DEFAULT_PUSH_PREFS, isExpoPushToken, makePushApi, normalizePushPrefs, registerPushTokenRequest, unregisterPushTokenRequest } from '../../src/partner/lib/pushApi.ts';
import type { ApiCall } from '../../src/partner/lib/partnerApi.ts';

const TOKEN = 'ExponentPushToken[abcDEF123456789]';

test('safeNotificationPath accepts in-app paths, the app scheme and our https hosts only', () => {
  assert.equal(safeNotificationPath('/orders?orderId=A1'), '/orders?orderId=A1');
  assert.equal(safeNotificationPath('funprintingpartner://messages?conversationId=c1'), '/messages?conversationId=c1');
  assert.equal(safeNotificationPath('funprintingpartner:///orders'), '/orders');
  assert.equal(safeNotificationPath('https://funprinting.store/partner/orders/A1'), '/partner/orders/A1');
  assert.equal(safeNotificationPath('https://WWW.funprinting.store/partner/chat?conversation=c1'), '/partner/chat?conversation=c1');
  assert.equal(safeNotificationPath('https://staging.example.dev/orders', ['staging.example.dev']), '/orders');
  // Rejected
  for (const bad of [
    undefined,
    '',
    '//evil.com/orders',
    '/\\evil.com',
    '/orders with space',
    'http://funprinting.store/orders',
    'https://evil.com/orders',
    'https://funprinting.store.evil.com/orders',
    'https://user:pw@funprinting.store/orders',
    'https://funprinting.store:8443/orders',
    'javascript:alert(1)',
    'intent://orders#Intent;end',
    'orders',
  ]) {
    assert.equal(safeNotificationPath(bad), null, String(bad));
  }
});

test('hostsOf reads hosts from WEB_URLS and skips junk', () => {
  assert.deepEqual(hostsOf(['https://a.example.com', 'not a url', 'https://B.example.com/x']), ['a.example.com', 'b.example.com']);
});

test('parseNotificationData keeps well-formed fields only', () => {
  assert.deepEqual(parseNotificationData({ url: '/orders', kind: 'new_order', orderId: 'ORD_1', conversationId: 'c-1', extra: 1 }), {
    url: '/orders',
    kind: 'new_order',
    orderId: 'ORD_1',
    conversationId: 'c-1',
  });
  assert.deepEqual(parseNotificationData({ orderId: '../x', conversationId: 5, url: 7 }), {});
  assert.deepEqual(parseNotificationData(null), {});
  assert.deepEqual(parseNotificationData('x'), {});
});

test('notificationTarget maps orders and chat to the right tab', () => {
  assert.deepEqual(notificationTarget({ url: '/orders', kind: 'new_order', orderId: 'A1' }), { pathname: '/orders', params: { orderId: 'A1' } });
  assert.deepEqual(notificationTarget({ url: 'https://funprinting.store/partner/orders/A2', kind: 'order' }), { pathname: '/orders', params: { orderId: 'A2' } });
  assert.deepEqual(notificationTarget({ url: '/partner/orders?orderId=A3' }), { pathname: '/orders', params: { orderId: 'A3' } });
  assert.deepEqual(notificationTarget({ url: '/partner/orders', kind: 'new_order' }), { pathname: '/orders' });
  assert.deepEqual(notificationTarget({ url: '/messages', kind: 'chat_message', conversationId: 'c1' }), { pathname: '/messages', params: { conversationId: 'c1' } });
  assert.deepEqual(notificationTarget({ url: 'https://funprinting.store/partner/chat?conversation=c2', kind: 'chat' }), { pathname: '/messages', params: { conversationId: 'c2' } });
  assert.deepEqual(notificationTarget({ url: '/partner/messages/c3' }), { pathname: '/messages', params: { conversationId: 'c3' } });
});

test('notificationTarget falls back to kind when the url is unsafe, unknown or missing', () => {
  assert.deepEqual(notificationTarget({ url: 'https://evil.com/orders', kind: 'chat', conversationId: 'c1' }), { pathname: '/messages', params: { conversationId: 'c1' } });
  assert.deepEqual(notificationTarget({ url: '/partner/settings/billing', kind: 'new_order', orderId: 'A1' }), { pathname: '/orders', params: { orderId: 'A1' } });
  assert.deepEqual(notificationTarget({ kind: 'new_order' }), { pathname: '/orders' });
  assert.deepEqual(notificationTarget({ conversationId: 'c9' }), { pathname: '/messages', params: { conversationId: 'c9' } });
  assert.deepEqual(notificationTarget({ url: 'https://evil.com' }), { pathname: '/' });
  assert.deepEqual(notificationTarget({ url: '/', kind: 'payout' }), { pathname: '/' });
  assert.deepEqual(notificationTarget(undefined), { pathname: '/' });
  // An id in the url that is not a safe id is dropped
  assert.deepEqual(notificationTarget({ url: '/orders?orderId=%3Cscript%3E', kind: 'new_order' }), { pathname: '/orders' });
});

test('foreground: chat for the open conversation is not shown, everything else is', () => {
  assert.equal(shouldPresentInForeground({ kind: 'chat', conversationId: 'c1', url: '/messages' }, 'c1'), false);
  assert.equal(shouldPresentInForeground({ kind: 'chat', conversationId: 'c2', url: '/messages' }, 'c1'), true);
  assert.equal(shouldPresentInForeground({ kind: 'chat', conversationId: 'c1' }, null), true);
  assert.equal(shouldPresentInForeground({ kind: 'new_order', orderId: 'A1', url: '/orders' }, 'c1'), true);
  assert.equal(shouldPresentInForeground(undefined, 'c1'), true);
});

test('push token request shapes match the server contract', () => {
  assert.deepEqual(registerPushTokenRequest(TOKEN, 'android'), { path: '/api/partner/push-token', method: 'POST', body: { token: TOKEN, platform: 'android' } });
  assert.deepEqual(registerPushTokenRequest(TOKEN, 'ios', { newOrders: true, chat: false }), {
    path: '/api/partner/push-token',
    method: 'POST',
    body: { token: TOKEN, platform: 'ios', pushPrefs: { newOrders: true, chat: false } },
  });
  // Partial prefs are completed with the defaults
  assert.deepEqual((registerPushTokenRequest(TOKEN, 'ios', { chat: false }).body as { pushPrefs: unknown }).pushPrefs, { newOrders: true, chat: false });
  assert.deepEqual(unregisterPushTokenRequest(TOKEN), { path: '/api/partner/push-token', method: 'DELETE', body: { token: TOKEN } });
});

test('pushPrefs normalisation and token format', () => {
  assert.deepEqual(DEFAULT_PUSH_PREFS, { newOrders: true, chat: true });
  assert.deepEqual(normalizePushPrefs(undefined), { newOrders: true, chat: true });
  assert.deepEqual(normalizePushPrefs({ newOrders: false, chat: 'no' }), { newOrders: false, chat: true });
  assert.equal(isExpoPushToken(TOKEN), true);
  assert.equal(isExpoPushToken('ExpoPushToken[abcdefgh12]'), true);
  assert.equal(isExpoPushToken('fcm-raw-token'), false);
  assert.equal(CHANNELS.orders.id, 'orders');
  assert.equal(CHANNELS.chat.id, 'chat');
});

test('makePushApi sends register/unregister and maps errors', async () => {
  const calls: { path: string; init?: { method?: string; body?: unknown } }[] = [];
  let reply: { ok: boolean; status: number; data: any } | Error = { ok: true, status: 200, data: { success: true } };
  const call: ApiCall = async (path, init) => {
    calls.push({ path, init });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const p = makePushApi(call);
  assert.deepEqual(await p.register(TOKEN, 'android', { newOrders: false, chat: true }), { ok: true });
  assert.equal(calls[0].path, '/api/partner/push-token');
  assert.equal(calls[0].init?.method, 'POST');
  assert.deepEqual(calls[0].init?.body, { token: TOKEN, platform: 'android', pushPrefs: { newOrders: false, chat: true } });
  assert.deepEqual(await p.unregister(TOKEN), { ok: true });
  assert.equal(calls[1].init?.method, 'DELETE');
  assert.deepEqual(calls[1].init?.body, { token: TOKEN });
  reply = { ok: false, status: 400, data: { error: 'Invalid token' } };
  assert.deepEqual(await p.register(TOKEN, 'ios'), { ok: false, status: 400, error: 'Invalid token' });
  reply = { ok: true, status: 200, data: { success: false } };
  assert.deepEqual(await p.register(TOKEN, 'ios'), { ok: false, status: 200, error: 'Request failed (200)' });
  reply = new Error('Network request failed');
  assert.equal((await p.unregister(TOKEN)).ok, false);
});
