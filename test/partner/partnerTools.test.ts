import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as logic from '../../src/partner/lib/jobLogic.ts';
import { activeShops, deviceShopRequest, jobActionRequest, makePartnerApi, posterPath, shopsRequest, shouldAskShop, type ApiCall, type Shop } from '../../src/partner/lib/partnerApi.ts';
import type { RouterPrinter } from '../../src/partner/lib/router.ts';

const NOW = Date.parse('2026-11-18T10:00:00Z');
const later = '2026-11-18T10:05:00Z';
const earlier = '2026-11-18T09:55:00Z';

test('jobTools: failed job gets Retry and Cancel, no Mark handled unless flagged', () => {
  assert.deepEqual(logic.jobTools({ status: 'failed', lastError: 'Printer offline', failureCount: 2 }, undefined, NOW), { retry: true, cancel: true, dismiss: false, reprint: false });
  assert.deepEqual(logic.jobTools({ status: 'failed', needsAttention: 'Failed 3 times' }, undefined, NOW), { retry: true, cancel: true, dismiss: true, reprint: false });
});

test('jobTools: flagged job held by a device with a live lease cannot be retried yet', () => {
  assert.deepEqual(logic.jobTools({ status: 'printing', needsAttention: 'stuck', leaseUntil: later }, undefined, NOW), { retry: false, cancel: true, dismiss: true, reprint: false });
  assert.equal(logic.jobTools({ status: 'claimed', needsAttention: 'stuck', leaseUntil: earlier }, undefined, NOW).retry, true);
});

test('jobTools: healthy, pending or cancelled jobs show no repair tools', () => {
  const none = { retry: false, cancel: false, dismiss: false, reprint: false };
  assert.deepEqual(logic.jobTools({ status: 'queued' }, undefined, NOW), none);
  assert.deepEqual(logic.jobTools({ status: 'printing', leaseUntil: later }, undefined, NOW), none);
  assert.deepEqual(logic.jobTools({ status: 'cancelled', needsAttention: 'x' }, undefined, NOW), none);
  assert.equal(logic.jobTools({ status: 'pending_acceptance', needsAttention: 'x' }, undefined, NOW).retry, false);
  assert.equal(logic.jobTools({ status: 'failed' }, { status: 'refunded' }, NOW).cancel, false);
});

test('jobTools: printed jobs get Print again while the order is still paid', () => {
  assert.deepEqual(logic.jobTools({ status: 'printed', printedAt: earlier }, { status: 'ready_for_pickup' }, NOW), { retry: false, cancel: false, dismiss: false, reprint: true });
  assert.equal(logic.jobTools({ status: 'printed' }, { status: 'completed' }, NOW).reprint, true);
  assert.equal(logic.jobTools({ status: 'printed' }, { status: 'cancelled' }, NOW).reprint, false);
  assert.equal(logic.jobTools({ status: 'printed' }, { status: 'printed', paymentStatus: 'refunded' }, NOW).reprint, false);
  // Printed once, failed afterwards: cannot be cancelled here (server refuses)
  assert.equal(logic.jobTools({ status: 'failed', printedAt: earlier }, undefined, NOW).cancel, false);
});

test('troubleText and cancel reason rules', () => {
  assert.equal(logic.troubleText({ status: 'failed', failureCount: 3, lastError: 'Printer offline' }), 'Failed 3 times: Printer offline');
  assert.equal(logic.troubleText({ status: 'failed', failureCount: 1 }), 'Failed 1 time');
  assert.equal(logic.troubleText({ status: 'queued', lastError: 'Out of paper' }), 'Out of paper');
  assert.equal(logic.troubleText({ status: 'queued', needsAttention: true }), 'Needs your attention');
  assert.equal(logic.troubleText({ status: 'queued' }), null);
  assert.equal(logic.validCancelReason('  ab '), false);
  assert.equal(logic.validCancelReason('Printer broken'), true);
  assert.equal(logic.validCancelReason('x'.repeat(201)), false);
});

test('COD completion goes through the shop cash confirmation', () => {
  assert.equal(logic.needsCashCollection({ paymentMethod: 'cod', paymentStatus: 'pending' }, 'completed'), true);
  assert.equal(logic.needsCashCollection({ paymentMethod: 'cod', paymentStatus: 'completed' }, 'completed'), false);
  assert.equal(logic.needsCashCollection({ paymentMethod: 'cod', paymentStatus: 'pending' }, 'ready_for_pickup'), false);
  assert.equal(logic.needsCashCollection({ paymentMethod: 'online' }, 'completed'), false);
});

test('partnerApi request shapes match the server contract', () => {
  assert.deepEqual(jobActionRequest('J/1', { action: 'retry' }), { path: '/api/partner/v1/jobs/J%2F1', method: 'POST', body: { action: 'retry' } });
  assert.deepEqual(jobActionRequest('J1', { action: 'reprint' }).body, { action: 'reprint' });
  assert.deepEqual(jobActionRequest('J1', { action: 'reprint', reason: '  ' }).body, { action: 'reprint' });
  assert.deepEqual(jobActionRequest('J1', { action: 'reprint', reason: ' Paper jam ' }).body, { action: 'reprint', reason: 'Paper jam' });
  assert.deepEqual(jobActionRequest('J1', { action: 'cancel', reason: ' Printer broken ' }).body, { action: 'cancel', reason: 'Printer broken' });
  assert.equal((jobActionRequest('J1', { action: 'cancel', reason: 'x'.repeat(300) }).body as { reason: string }).reason.length, 200);
  assert.deepEqual(jobActionRequest('J1', { action: 'dismiss_attention' }).body, { action: 'dismiss_attention' });
  assert.deepEqual(shopsRequest(), { path: '/api/partner/shops', method: 'GET' });
  assert.deepEqual(deviceShopRequest('s1'), { path: '/api/partner/devices/self', method: 'PATCH', body: { shopId: 's1' } });
  assert.deepEqual(deviceShopRequest(null), { path: '/api/partner/devices/self', method: 'PATCH', body: { shopId: null } });
  assert.equal(posterPath('a b'), '/api/partner/shops/a%20b/poster?size=a4');
  assert.equal(posterPath('s1', 'a5'), '/api/partner/shops/s1/poster?size=a5');
});

function fakeCall(reply: { ok: boolean; status: number; data: any } | Error) {
  const calls: { path: string; init?: { method?: string; body?: unknown } }[] = [];
  const call: ApiCall = async (path, init) => {
    calls.push({ path, init });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { calls, call };
}

test('partnerApi sends the request and maps results and errors', async () => {
  const ok = fakeCall({ ok: true, status: 200, data: { success: true, cancelled: true, refundId: 'rf_1', refundPending: false, job: { jobId: 'J1' } } });
  const r = await makePartnerApi(ok.call).jobAction('J1', { action: 'cancel', reason: 'Printer broken' });
  assert.deepEqual(ok.calls, [{ path: '/api/partner/v1/jobs/J1', init: { method: 'POST', body: { action: 'cancel', reason: 'Printer broken' } } }]);
  assert.deepEqual(r, { ok: true, job: { jobId: 'J1' }, cancelled: true, refundId: 'rf_1', refundPending: false });

  const conflict = fakeCall({ ok: false, status: 409, data: { success: false, error: 'Already printed' } });
  assert.deepEqual(await makePartnerApi(conflict.call).jobAction('J1', { action: 'retry' }), { ok: false, status: 409, error: 'Already printed' });

  const offline = fakeCall(new Error('Network request failed'));
  const off = await makePartnerApi(offline.call).jobAction('J1', { action: 'retry' });
  assert.equal(off.ok, false);

  const shops = fakeCall({ ok: true, status: 200, data: { success: true, shops: [{ _id: 's1', name: 'Main' }] } });
  assert.deepEqual(await makePartnerApi(shops.call).listShops(), { ok: true, shops: [{ _id: 's1', name: 'Main' }] });
  assert.deepEqual(shops.calls[0], { path: '/api/partner/shops', init: { method: 'GET' } });

  const patch = fakeCall({ ok: true, status: 200, data: { success: true } });
  assert.deepEqual(await makePartnerApi(patch.call).setDeviceShop(null), { ok: true });
  assert.deepEqual(patch.calls[0], { path: '/api/partner/devices/self', init: { method: 'PATCH', body: { shopId: null } } });
});

test('shop picker: active shops only, ask when several and none chosen', () => {
  const shops: Shop[] = [{ _id: 'a', name: 'A' }, { _id: 'b', name: 'B', isActive: false }, { _id: 'c', name: 'C', isActive: true }];
  assert.deepEqual(activeShops(shops).map((s) => s._id), ['a', 'c']);
  assert.equal(shouldAskShop(shops, null), true);
  assert.equal(shouldAskShop(shops, 'b'), true); // inactive shop does not count
  assert.equal(shouldAskShop(shops, 'c'), false);
  assert.equal(shouldAskShop([shops[0]], null), false);
});

test('a reprinted job is picked up again and printed from the first file', () => {
  const printer: RouterPrinter = { id: 'p', name: 'P', enabled: true, caps: { color: true, duplex: true, a3: true, pdf: true } };
  const file: logic.JobFile = { url: 'https://c.example/a.pdf', printUrl: 'https://c.example/a.pdf', name: 'a.pdf', mime: 'application/pdf' };
  const before: logic.Job = { jobId: 'J1', orderId: 'O1', status: 'printed', files: [file, file], reprintCount: 0, createdAt: earlier };
  const requeued: logic.Job = { ...before, status: 'queued', reprintCount: 1 };
  // The station skips only jobs it cannot print, not jobs it printed before
  assert.equal(logic.nextJob([before], [printer], new Set()), null);
  assert.equal(logic.nextJob([requeued], [printer], new Set())?.jobId, 'J1');
  // A saved half-run from before the reprint does not skip files of the new run
  assert.deepEqual(logic.filesAlreadyDone({ job: before, done: [0, 1] }, requeued), []);
  // Same run (app restarted mid-job): resume after the printed files
  assert.deepEqual(logic.filesAlreadyDone({ job: requeued, done: [0] }, { reprintCount: 1 }), [0]);
  assert.deepEqual(logic.filesAlreadyDone({ job: { reprintCount: undefined }, done: [0] }, { reprintCount: 0 }), [0]);
});
