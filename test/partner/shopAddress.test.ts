import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shopAddressLine } from '../../src/partner/lib/partnerApi.ts';

test('a shop address object becomes one line (the Shop tab crashed rendering the object)', () => {
  assert.equal(shopAddressLine({ street: 'Station Road', city: 'Haldwani', state: 'Uttarakhand', zipCode: '263139' }), 'Station Road, Haldwani, Uttarakhand, 263139');
  assert.equal(shopAddressLine({ street: '', city: 'Haldwani' }), 'Haldwani');
  assert.equal(shopAddressLine({}), '');
});

test('a string, null or missing address is handled', () => {
  assert.equal(shopAddressLine(' MG Road '), 'MG Road');
  assert.equal(shopAddressLine(null), '');
  assert.equal(shopAddressLine(undefined), '');
});
