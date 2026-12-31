import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountConfirmOk,
  accountDeleteBody,
  deletionHelpUrl,
  describeDeleteResponse,
  shopDeleteBody,
  shopNameMatches,
} from '../../src/shared/lib/accountDeletion.ts';

test('accountConfirmOk: DELETE exactly (spaces around are fine)', () => {
  assert.equal(accountConfirmOk('DELETE'), true);
  assert.equal(accountConfirmOk('  DELETE '), true);
  assert.equal(accountConfirmOk('delete'), false);
  assert.equal(accountConfirmOk('DELET'), false);
  assert.equal(accountConfirmOk(''), false);
  assert.deepEqual(accountDeleteBody(), { confirm: 'DELETE' });
});

test('shopNameMatches: case-insensitive, trimmed, inner spaces collapsed; empty never matches', () => {
  assert.equal(shopNameMatches('sharma prints', 'Sharma Prints'), true);
  assert.equal(shopNameMatches('  SHARMA   PRINTS ', 'Sharma Prints'), true);
  assert.equal(shopNameMatches('Sharma Print', 'Sharma Prints'), false);
  assert.equal(shopNameMatches('', ''), false);
  assert.equal(shopNameMatches('x', null), false);
  assert.deepEqual(shopDeleteBody(' Sharma Prints '), { confirm: 'Sharma Prints' });
});

test('deletionHelpUrl uses the active host', () => {
  assert.equal(deletionHelpUrl('https://funprintingstore.vercel.app/'), 'https://funprintingstore.vercel.app/account/delete');
});

test('describeDeleteResponse: success and each error', () => {
  assert.deepEqual(describeDeleteResponse(200, { success: true }), { ok: true });
  assert.equal(describeDeleteResponse(200, { success: false, code: 'x' }).ok, false);
  const busy = describeDeleteResponse(409, { success: false, code: 'orders_in_progress', error: '2 orders are still printing.' });
  assert.deepEqual(busy, { ok: false, code: 'orders_in_progress', message: '2 orders are still printing.' });
  const busyNoText = describeDeleteResponse(409, { success: false, code: 'orders_in_progress' });
  assert.ok(!busyNoText.ok && /in progress/.test(busyNoText.message));
  for (const code of ['confirm_required', 'confirm_mismatch'] as const) {
    const r = describeDeleteResponse(400, { success: false, code, error: 'raw' });
    assert.ok(!r.ok && r.code === code && r.message !== 'raw');
  }
  const owner = describeDeleteResponse(403, { success: false, code: 'owner_only' });
  assert.ok(!owner.ok && /owner/.test(owner.message));
  const limited = describeDeleteResponse(429, {});
  assert.ok(!limited.ok && limited.code === 'rate_limited' && /wait a minute/i.test(limited.message));
  const unauth = describeDeleteResponse(401, { error: 'Unauthorized' });
  assert.ok(!unauth.ok && unauth.code === 'unauthorized' && /sign in again/i.test(unauth.message));
  const other = describeDeleteResponse(500, { error: 'Database down' });
  assert.ok(!other.ok && other.message === 'Database down');
});
