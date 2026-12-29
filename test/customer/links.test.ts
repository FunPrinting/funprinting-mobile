import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseShopCode, parseLink, parseShopCode } from '../../src/customer/lib/links.ts';

const HOSTS = ['funprintingstore.vercel.app', 'fun-printing.vercel.app', 'www.funprinting.store'];

test('shop links on our hosts give the code, upper-cased', () => {
  assert.equal(parseShopCode('https://funprintingstore.vercel.app/s/AB7K9Q', HOSTS), 'AB7K9Q');
  assert.equal(parseShopCode('https://funprintingstore.vercel.app/s/ab7k9q', HOSTS), 'AB7K9Q');
  assert.equal(parseShopCode('https://www.funprinting.store/s/AB7K9Q/', HOSTS), 'AB7K9Q');
  assert.equal(parseShopCode('https://FunPrintingStore.vercel.app/s/AB7K9Q?utm=poster#top', HOSTS), 'AB7K9Q');
  assert.equal(parseShopCode('  https://fun-printing.vercel.app/s/AB7K9Q  ', HOSTS), 'AB7K9Q');
});

test('bare codes from the poster', () => {
  assert.equal(parseShopCode('ab7k9q', HOSTS), 'AB7K9Q');
  assert.equal(parseShopCode(' AB7K9Q\n', HOSTS), 'AB7K9Q');
  // Look-alikes (0, O, 1, I, L) are not in the alphabet; wrong lengths fail
  assert.equal(normaliseShopCode('AB0K9Q'), null);
  assert.equal(normaliseShopCode('ABOK9Q'), null);
  assert.equal(normaliseShopCode('AB1K9Q'), null);
  assert.equal(normaliseShopCode('AB7K9'), null);
  assert.equal(normaliseShopCode('AB7K9QQ'), null);
});

test('links to other hosts, other schemes and other paths are refused', () => {
  assert.equal(parseShopCode('https://evil.example/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://funprintingstore.vercel.app.evil.example/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://evil.example/funprintingstore.vercel.app/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://user@funprintingstore.vercel.app/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('http://funprintingstore.vercel.app/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://funprintingstore.vercel.app:8443/s/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://funprintingstore.vercel.app/x/AB7K9Q', HOSTS), null);
  assert.equal(parseShopCode('https://funprintingstore.vercel.app/s/AB7K9Q/extra', HOSTS), null);
  assert.equal(parseShopCode('https://funprintingstore.vercel.app/s/NOTACODE', HOSTS), null);
  assert.equal(parseShopCode('javascript:alert(1)', HOSTS), null);
  assert.equal(parseShopCode('', HOSTS), null);
});

test('order links give the order id', () => {
  assert.deepEqual(parseLink('https://funprintingstore.vercel.app/orders/ORD123456789', HOSTS), { kind: 'order', id: 'ORD123456789' });
  assert.equal(parseLink('https://funprintingstore.vercel.app/orders/..%2F..', HOSTS), null);
  assert.equal(parseLink('https://evil.example/orders/ORD123456789', HOSTS), null);
});
