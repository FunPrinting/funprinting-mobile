import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addressFromGeo,
  buildPayoutBody,
  buildRegisterBody,
  cleanAccountNumber,
  describePayoutResponse,
  describeRegisterResponse,
  normalizeIfsc,
  normalizePhone,
  parseNotAPartner,
  parsePayoutResponse,
  payoutStatusLabel,
  validateAddress,
  validateBank,
  validateShopDetails,
  validateUpi,
  validIfsc,
  validName,
  validPincode,
  validVpa,
} from '../../src/partner/lib/onboarding.ts';

const shop = { shopName: '  Sharma   Prints ', ownerName: 'Ravi Sharma', phone: '+91 98765 43210' };
const address = { line1: '12 MG Road', line2: '', city: 'Pune', state: 'Maharashtra', pincode: '411001' };

test('parseNotAPartner: ticket with token, null without (older server keeps the website link)', () => {
  assert.deepEqual(parseNotAPartner({ success: false, code: 'not_a_partner', applyUrl: '/partner', onboardingToken: 'tok', email: 'a@b.in', name: ' Ravi ' }), {
    token: 'tok',
    email: 'a@b.in',
    name: 'Ravi',
  });
  assert.deepEqual(parseNotAPartner({ code: 'not_a_partner', onboardingToken: 'tok', email: 'a@b.in', name: null }), { token: 'tok', email: 'a@b.in', name: null });
  assert.equal(parseNotAPartner({ code: 'not_a_partner', applyUrl: '/partner' }), null);
  assert.equal(parseNotAPartner({ code: 'not_a_partner', onboardingToken: '  ' }), null);
  assert.equal(parseNotAPartner({ code: 'partner_pending_approval', onboardingToken: 'tok' }), null);
  assert.equal(parseNotAPartner(null), null);
});

test('phone: strips +91, 91, 0, spaces and dashes; must start 6-9', () => {
  assert.equal(normalizePhone('+91 98765 43210'), '9876543210');
  assert.equal(normalizePhone('919876543210'), '9876543210');
  assert.equal(normalizePhone('09876543210'), '9876543210');
  assert.equal(normalizePhone('98765-43210'), '9876543210');
  assert.equal(normalizePhone('5876543210'), null);
  assert.equal(normalizePhone('987654321'), null);
  assert.equal(normalizePhone('98765432100'), null);
});

test('pincode, names', () => {
  assert.ok(validPincode('411001'));
  assert.ok(!validPincode('41100'));
  assert.ok(!validPincode('011001'));
  assert.ok(!validPincode('41100a'));
  assert.ok(validName('Ab'));
  assert.ok(!validName(' A '));
  assert.ok(validName('x'.repeat(80)));
  assert.ok(!validName('x'.repeat(81)));
});

test('VPA', () => {
  assert.ok(validVpa('ravi.sharma-1_x@okhdfc'));
  assert.ok(validVpa(' Ravi@OkAxis '));
  assert.ok(!validVpa('r@okhdfc'));
  assert.ok(!validVpa('ravi@ok1'));
  assert.ok(!validVpa('ravi'));
  assert.ok(!validVpa('ra vi@okhdfc'));
});

test('IFSC is uppercased; fifth character is 0', () => {
  assert.equal(normalizeIfsc(' hdfc0001234 '), 'HDFC0001234');
  assert.ok(validIfsc('hdfc0001234'));
  assert.ok(validIfsc('SBIN0ABC123'));
  assert.ok(!validIfsc('HDFC1001234'));
  assert.ok(!validIfsc('HDF00001234'));
  assert.ok(!validIfsc('HDFC000123'));
});

test('bank: 9-18 digits and the confirm field must match', () => {
  const ok = { accountNumber: '1234 5678 9012', confirmAccountNumber: '123456789012', ifsc: 'hdfc0001234', beneficiaryName: 'Ravi Sharma' };
  assert.deepEqual(validateBank(ok), {});
  assert.ok(validateBank({ ...ok, accountNumber: '12345678', confirmAccountNumber: '12345678' }).accountNumber);
  assert.ok(validateBank({ ...ok, accountNumber: '1'.repeat(19), confirmAccountNumber: '1'.repeat(19) }).accountNumber);
  assert.equal(cleanAccountNumber('12 34-56'), '123456');
  assert.ok(validateBank({ ...ok, confirmAccountNumber: '123456789013' }).confirmAccountNumber);
  assert.ok(validateBank({ ...ok, ifsc: 'xx' }).ifsc);
  assert.ok(validateBank({ ...ok, beneficiaryName: 'R' }).beneficiaryName);
  assert.deepEqual(buildPayoutBody({ method: 'bank_account', ...ok }), {
    method: 'bank_account',
    accountNumber: '123456789012',
    confirmAccountNumber: '123456789012',
    ifsc: 'HDFC0001234',
    beneficiaryName: 'Ravi Sharma',
  });
  assert.throws(() => buildPayoutBody({ method: 'bank_account', ...ok, confirmAccountNumber: '1' }));
});

test('UPI body', () => {
  assert.ok(validateUpi({ vpa: 'x', beneficiaryName: 'Ravi' }).vpa);
  assert.deepEqual(buildPayoutBody({ method: 'upi', vpa: ' Ravi@OkHdfc ', beneficiaryName: ' Ravi  Sharma ' }), { method: 'upi', vpa: 'ravi@okhdfc', beneficiaryName: 'Ravi Sharma' });
  assert.throws(() => buildPayoutBody({ method: 'upi', vpa: 'bad', beneficiaryName: 'Ravi' }));
});

test('shop details and address validation', () => {
  assert.deepEqual(validateShopDetails(shop), {});
  const e = validateShopDetails({ shopName: 'A', ownerName: '', phone: '123' });
  assert.deepEqual(Object.keys(e).sort(), ['ownerName', 'phone', 'shopName']);
  assert.deepEqual(validateAddress(address), {});
  assert.deepEqual(Object.keys(validateAddress({ line1: '', line2: '', city: '', state: '', pincode: '12' })).sort(), ['city', 'line1', 'pincode', 'state']);
});

test('register body: cleaned fields, optional line2 and location', () => {
  assert.deepEqual(buildRegisterBody(shop, address), {
    shopName: 'Sharma Prints',
    ownerName: 'Ravi Sharma',
    phone: '9876543210',
    address: { line1: '12 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
  });
  const b = buildRegisterBody(shop, { ...address, line2: ' Near station ' }, { lat: 18.52043012, lng: 73.8567439 });
  assert.equal(b.address.line2, 'Near station');
  assert.deepEqual(b.location, { lat: 18.52043, lng: 73.856744 });
  assert.equal(buildRegisterBody(shop, address, { lat: 0, lng: 0 }).location, undefined);
  assert.equal(buildRegisterBody(shop, address, { lat: NaN, lng: 1 }).location, undefined);
  assert.throws(() => buildRegisterBody({ ...shop, phone: '1' }, address));
});

test('addressFromGeo fills what the geocoder knows', () => {
  assert.deepEqual(addressFromGeo({ street: '12 MG Road', city: 'Pune', state: 'Maharashtra', zipCode: '411 001' }), { line1: '12 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001' });
  assert.deepEqual(addressFromGeo({ zipCode: '12' }), {});
});

test('register responses', () => {
  const session = { access_token: 'a', refresh_token: 'r', device_id: 'd', partner_id: 'p' };
  assert.deepEqual(describeRegisterResponse(201, { success: true, session }), { kind: 'ok', session });
  assert.equal(describeRegisterResponse(201, { success: true }).kind, 'error');
  assert.deepEqual(describeRegisterResponse(400, { code: 'invalid', error: 'Pincode is wrong', field: 'address.pincode' }), { kind: 'invalid', message: 'Pincode is wrong', field: 'pincode' });
  assert.equal(describeRegisterResponse(401, { code: 'invalid_token' }).kind, 'token_expired');
  assert.equal(describeRegisterResponse(409, { code: 'already_partner' }).kind, 'already_partner');
  assert.equal(describeRegisterResponse(500, {}).kind, 'error');
  assert.equal(describeRegisterResponse(429, {}).kind, 'error');
});

test('payout responses keep only the masked fields', () => {
  assert.equal(parsePayoutResponse({ payout: null }), null);
  assert.equal(parsePayoutResponse({}), undefined);
  assert.equal(parsePayoutResponse({ payout: { method: 'cash', display: 'x' } }), undefined);
  const p = parsePayoutResponse({ payout: { method: 'bank_account', display: 'HDFC ••••9012', beneficiaryName: 'Ravi', status: 'failed', failureReason: 'Name mismatch', updatedAt: '2025-01-01', accountNumber: '123456789012' } });
  assert.deepEqual(p, { method: 'bank_account', display: 'HDFC ••••9012', beneficiaryName: 'Ravi', status: 'failed', failureReason: 'Name mismatch', updatedAt: '2025-01-01' });
  const ok = describePayoutResponse(200, { payout: { method: 'upi', display: 'ra••@okhdfc', beneficiaryName: 'Ravi', status: 'active' } });
  assert.ok(ok.ok && ok.payout?.status === 'active');
});

test('payout errors → messages', () => {
  const inv = describePayoutResponse(400, { code: 'invalid_payout', error: 'Bad IFSC', field: 'ifsc' });
  assert.deepEqual(inv, { ok: false, code: 'invalid_payout', message: 'Bad IFSC', field: 'ifsc' });
  assert.equal(describePayoutResponse(422, { code: 'payout_rejected', error: 'Account closed' }).ok, false);
  const r = describePayoutResponse(422, { code: 'payout_rejected', error: 'Account closed' });
  assert.ok(!r.ok && r.message === 'Account closed');
  const u = describePayoutResponse(503, { code: 'payouts_unavailable' });
  assert.ok(!u.ok && /cash \(COD\)/.test(u.message));
  const rl = describePayoutResponse(429, {});
  assert.ok(!rl.ok && rl.code === 'rate_limited');
  assert.equal(describePayoutResponse(200, { nope: 1 }).ok, false);
});

test('status chip', () => {
  const base = { method: 'bank_account' as const, display: 'x', beneficiaryName: 'R' };
  assert.equal(payoutStatusLabel({ ...base, status: 'active' }).label, 'Active');
  assert.match(payoutStatusLabel({ ...base, status: 'pending' }).note!, /15 minutes/);
  assert.equal(payoutStatusLabel({ ...base, status: 'failed', failureReason: 'Name mismatch' }).note, 'Name mismatch');
});
