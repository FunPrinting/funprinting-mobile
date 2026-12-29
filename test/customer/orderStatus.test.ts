import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canConfirmPickup, needsPayment, timeline } from '../../src/customer/lib/orderStatus.ts';

const pickup = { type: 'pickup' as const };

test('pickup can be confirmed only for paid, printed pickup orders', () => {
  assert.equal(canConfirmPickup({ status: 'ready_for_pickup', paymentStatus: 'completed', deliveryOption: pickup }), true);
  assert.equal(canConfirmPickup({ status: 'printed', paymentStatus: 'completed', deliveryOption: pickup }), true);
  // Cash on pickup not yet settled by the shop
  assert.equal(canConfirmPickup({ status: 'ready_for_pickup', paymentStatus: 'cod_pending', paymentMethod: 'cod', deliveryOption: pickup }), false);
  assert.equal(canConfirmPickup({ status: 'printing', paymentStatus: 'completed', deliveryOption: pickup }), false);
  assert.equal(canConfirmPickup({ status: 'ready_for_pickup', paymentStatus: 'completed', deliveryOption: { type: 'delivery' } }), false);
});

test('timeline marks done and current steps', () => {
  const t = timeline({ status: 'printing', paymentMethod: 'online', deliveryOption: pickup });
  assert.deepEqual(t.map((s) => s.state), ['done', 'done', 'current', 'todo', 'todo']);
  assert.deepEqual(timeline({ status: 'completed', deliveryOption: pickup }).map((s) => s.state), ['done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(timeline({ status: 'pending_payment', deliveryOption: pickup }).map((s) => s.state), ['todo', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(timeline({ status: 'dispatched', deliveryOption: { type: 'delivery' } })[3].label, 'On the way');
});

test('unpaid online orders need payment; COD orders do not', () => {
  assert.equal(needsPayment({ status: 'pending_payment', paymentMethod: 'online', paymentStatus: 'pending' }), true);
  assert.equal(needsPayment({ status: 'pending_cod_approval', paymentMethod: 'cod' }), false);
});
