import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inAppRoute, notificationOrderId, notificationTarget, readPushData, targetFromUrl } from '../../src/customer/lib/notificationLinks.ts';

const HOSTS = ['funprintingstore.vercel.app', 'fun-printing.vercel.app', 'www.funprinting.store'];
const OPTS = { webBase: 'https://funprintingstore.vercel.app', hosts: HOSTS };

test('order notifications open the order screen', () => {
  assert.deepEqual(notificationTarget({ kind: 'order_status', orderId: 'FP12345', url: '/orders/FP12345' }, OPTS), { type: 'route', href: '/orders/FP12345' });
  assert.deepEqual(notificationTarget({ kind: 'order', orderId: 'FP12345' }, OPTS), { type: 'route', href: '/orders/FP12345' });
  // orderId wins over a url for order kinds
  assert.deepEqual(notificationTarget({ kind: 'order', orderId: 'FP12345', url: 'https://evil.example/' }, OPTS), { type: 'route', href: '/orders/FP12345' });
  // Only a url
  assert.deepEqual(notificationTarget({ url: 'https://www.funprinting.store/orders/FP999' }, OPTS), { type: 'route', href: '/orders/FP999' });
  assert.deepEqual(notificationTarget({ url: 'funprinting://orders/FP999' }, OPTS), { type: 'route', href: '/orders/FP999' });
  assert.deepEqual(notificationTarget({ url: 'funprinting:///orders/FP999' }, OPTS), { type: 'route', href: '/orders/FP999' });
});

test('chat notifications open the web chat in the in-app browser', () => {
  assert.deepEqual(notificationTarget({ kind: 'chat', conversationId: 'abc123', url: '/chat/abc123' }, OPTS), { type: 'browser', url: 'https://funprintingstore.vercel.app/chat/abc123' });
  assert.deepEqual(notificationTarget({ kind: 'chat_message', conversationId: 'abc123' }, { ...OPTS, webBase: 'https://fun-printing.vercel.app/' }), { type: 'browser', url: 'https://fun-printing.vercel.app/chat/abc123' });
  // Bad id: falls back to a url on our host, never another site
  assert.deepEqual(notificationTarget({ kind: 'chat', conversationId: '../x', url: 'https://fun-printing.vercel.app/chat/abc' }, OPTS), { type: 'browser', url: 'https://fun-printing.vercel.app/chat/abc' });
  assert.equal(notificationTarget({ kind: 'chat', conversationId: 'a/b', url: 'https://evil.example/chat/abc' }, OPTS), null);
  assert.equal(notificationTarget({ kind: 'chat' }, OPTS), null);
  // A chat notification never opens an order route
  assert.equal(notificationTarget({ kind: 'chat', url: '/orders/FP12345' }, OPTS), null);
});

test('urls that are not ours are ignored', () => {
  for (const url of [
    'https://evil.example/orders/FP12345',
    'https://funprintingstore.vercel.app.evil.example/orders/FP12345',
    'http://funprintingstore.vercel.app/orders/FP12345',
    'https://user:pw@funprintingstore.vercel.app/orders/FP12345',
    'javascript:alert(1)',
    'intent://orders/FP12345#Intent;scheme=funprinting;end',
    '//evil.example/orders/FP12345',
    '/\\evil.example',
    'otherapp://orders/FP12345',
    '/admin',
    '/orders/a',
    '/orders/FP1/extra',
    'funprinting://settings',
    'https://funprintingstore.vercel.app/admin',
  ]) {
    assert.equal(notificationTarget({ url }, OPTS), null, url);
  }
  assert.equal(notificationTarget(null, OPTS), null);
  assert.equal(notificationTarget('x', OPTS), null);
  assert.equal(notificationTarget({ orderId: 'bad id!' }, OPTS), null);
});

test('in-app routes are normalised', () => {
  assert.equal(inAppRoute('/'), '/');
  assert.equal(inAppRoute('/orders/'), '/orders');
  assert.equal(inAppRoute('/account?x=1'), '/account');
  assert.equal(inAppRoute('/s/ab7k9q'), '/s/AB7K9Q');
  assert.equal(inAppRoute('/s/AB0K9Q'), null);
  assert.equal(inAppRoute('/orders/%E0%A4'), null);
  assert.deepEqual(targetFromUrl('https://funprintingstore.vercel.app/s/AB7K9Q', HOSTS), { type: 'route', href: '/s/AB7K9Q' });
  assert.deepEqual(targetFromUrl('https://funprintingstore.vercel.app/orders', HOSTS), { type: 'route', href: '/orders' });
});

test('push data is read defensively', () => {
  assert.deepEqual(readPushData({ url: 1, kind: 'order', orderId: 'FP1234', extra: true }), { url: undefined, kind: 'order', orderId: 'FP1234', conversationId: undefined });
  assert.deepEqual(readPushData(undefined), {});
});

test('the order a notification is about', () => {
  assert.equal(notificationOrderId({ kind: 'order', orderId: 'FP12345' }, HOSTS), 'FP12345');
  assert.equal(notificationOrderId({ url: 'funprinting://orders/FP777' }, HOSTS), 'FP777');
  assert.equal(notificationOrderId({ kind: 'chat', orderId: 'FP12345' }, HOSTS), null);
  assert.equal(notificationOrderId({ url: 'https://evil.example/orders/FP777' }, HOSTS), null);
});
