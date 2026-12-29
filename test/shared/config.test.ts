import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { WEB_HOSTS, WEB_URL, WEB_URLS, fetchWeb, getActiveWebUrl, resolveReachableWebUrl, setActiveWebUrl } from '../../src/shared/config.ts';

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = (status: number) => new Response('<html>Not Found</html>', { status, headers: { 'content-type': 'text/html' } });

function recorder(handler: (url: string, n: number) => Response | Promise<Response>) {
  const calls: string[] = [];
  const fetchImpl = (async (url: RequestInfo | URL) => {
    calls.push(String(url));
    return handler(String(url), calls.length);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

beforeEach(() => setActiveWebUrl(WEB_URL));

test('defaults to funprintingstore.vercel.app first with fallbacks', () => {
  assert.equal(WEB_URL, 'https://funprintingstore.vercel.app');
  assert.deepEqual(WEB_URLS, ['https://funprintingstore.vercel.app', 'https://fun-printing.vercel.app', 'https://www.funprinting.store']);
  assert.ok(WEB_HOSTS.includes('funprintingstore.vercel.app'));
});

test('GET fails over on a network error and a non-JSON 404, then remembers the working host', async () => {
  const r = recorder((url) => {
    if (url.startsWith('https://funprintingstore.vercel.app')) throw new TypeError('Network request failed');
    if (url.startsWith('https://fun-printing.vercel.app')) return html(404);
    return json(200, { ok: true });
  });
  const res = await fetchWeb('/api/shops/AB7K9Q', { fetchImpl: r.fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(r.calls.length, 3);
  assert.equal(getActiveWebUrl(), 'https://www.funprinting.store');
});

test('GET does not fail over on JSON API errors', async () => {
  const r = recorder(() => json(401, { error: 'unauthorized' }));
  const res = await fetchWeb('/api/orders', { fetchImpl: r.fetchImpl });
  assert.equal(res.status, 401);
  assert.equal(r.calls.length, 1);
});

test('POST is never retried after a response, even an HTML 404 or 5xx', async () => {
  for (const res of [html(404), html(502), json(500), new Response('', { status: 522 })]) {
    const r = recorder(() => res.clone());
    const out = await fetchWeb('/api/checkout', { method: 'POST', body: '{}', fetchImpl: r.fetchImpl });
    assert.equal(out.status, res.status);
    assert.deepEqual(r.calls, ['https://funprintingstore.vercel.app/api/checkout']);
  }
});

test('POST fails over only on a connection error before any response', async () => {
  const r = recorder((url) => {
    if (url.startsWith('https://funprintingstore.vercel.app')) throw new TypeError('Network request failed');
    return json(200, { success: true });
  });
  const res = await fetchWeb('/api/checkout', { method: 'POST', body: '{}', fetchImpl: r.fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(r.calls.length, 2);
});

test('POST that times out is not sent again (the server may be processing it)', async () => {
  const r = recorder(
    (_url) =>
      new Promise<Response>((_resolve, reject) => {
        setTimeout(() => reject(new TypeError('Network request failed')), 30);
      })
  );
  await assert.rejects(fetchWeb('/api/checkout', { method: 'POST', body: '{}', timeoutMs: 10, fetchImpl: r.fetchImpl }));
  assert.equal(r.calls.length, 1);
});

test('POST with a non-network error is not retried', async () => {
  const r = recorder(() => {
    throw new Error('something else');
  });
  await assert.rejects(fetchWeb('/api/photo-sheet', { method: 'POST', fetchImpl: r.fetchImpl }), /something else/);
  assert.equal(r.calls.length, 1);
});

test('resolveReachableWebUrl skips non-JSON responses', async () => {
  const r = recorder((url) => (url.startsWith('https://funprintingstore.vercel.app') ? html(404) : json(200)));
  assert.equal(await resolveReachableWebUrl(500, r.fetchImpl), 'https://fun-printing.vercel.app');
  assert.equal(getActiveWebUrl(), 'https://fun-printing.vercel.app');
});
