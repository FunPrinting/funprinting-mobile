import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeAcceptResponse,
  describeDeclineResponse,
  expiryLabel,
  formatDay,
  INVITE_EXPIRED,
  invitationTitle,
  inviteErrorMessage,
  parseInvitations,
  withoutInvitation,
} from '../../src/partner/lib/invites.ts';
import { parseNotAPartner } from '../../src/partner/lib/onboarding.ts';

const body = {
  success: false,
  code: 'not_a_partner',
  onboardingToken: 'tok',
  email: 'asha@shop.in',
  name: 'Asha',
  applyUrl: '/partner',
  invites: [
    { id: 'i1', shopName: ' Sharma Xerox ', invitedBy: 'Ravi', expiresAt: '2026-03-08T12:00:00.000Z' },
    { id: 'i2', shopName: 'Copy Corner', invitedBy: null, expiresAt: '2026-03-09T12:00:00.000Z' },
    { id: 'i1', shopName: 'dup' },
    { shopName: 'no id' },
    null,
  ],
};

test('parseInvitations: reads invites, drops bad and duplicate ones; absent on older servers → []', () => {
  assert.deepEqual(parseInvitations(body), [
    { id: 'i1', shopName: 'Sharma Xerox', invitedBy: 'Ravi', expiresAt: '2026-03-08T12:00:00.000Z' },
    { id: 'i2', shopName: 'Copy Corner', invitedBy: null, expiresAt: '2026-03-09T12:00:00.000Z' },
  ]);
  assert.deepEqual(parseInvitations({ code: 'not_a_partner', onboardingToken: 'tok' }), []);
  assert.deepEqual(parseInvitations({ invites: [] }), []);
  assert.deepEqual(parseInvitations(null), []);
  assert.deepEqual(parseInvitations({ invites: [{ id: 'x' }] }), [{ id: 'x', shopName: 'a print shop', invitedBy: null, expiresAt: null }]);
  // The ticket itself is unchanged by invites
  assert.deepEqual(parseNotAPartner(body), { token: 'tok', email: 'asha@shop.in', name: 'Asha' });
});

test('invitationTitle and expiry label', () => {
  const [a, b] = parseInvitations(body);
  assert.equal(invitationTitle(a), 'Ravi invited you to Sharma Xerox');
  assert.equal(invitationTitle(b), 'The owner invited you to Copy Corner');
  const now = Date.parse('2026-03-02T00:00:00.000Z');
  assert.equal(formatDay('2026-03-08T12:00:00.000Z'), '8 Mar 2026');
  assert.equal(formatDay('nope'), '');
  assert.equal(formatDay(null), '');
  assert.equal(expiryLabel(a.expiresAt, false, now), 'Expires 8 Mar 2026');
  assert.equal(expiryLabel(a.expiresAt, true, now), 'Expired');
  assert.equal(expiryLabel(a.expiresAt, false, Date.parse('2026-03-09T00:00:00.000Z')), 'Expired');
  assert.equal(expiryLabel(null, false, now), '');
});

test('describeAcceptResponse: session on 200; every error code', () => {
  const session = { accessToken: 'a', refreshToken: 'r' };
  assert.deepEqual(describeAcceptResponse(200, { success: true, session }), { kind: 'ok', session });
  assert.equal(describeAcceptResponse(200, { success: true }).kind, 'error');
  assert.deepEqual(describeAcceptResponse(410, { success: false, code: 'invite_expired', error: 'x' }), { kind: 'gone', message: INVITE_EXPIRED });
  assert.equal(INVITE_EXPIRED, 'This invitation has expired. Ask the owner to send a new one.');
  const cases: [number, string, string][] = [
    [404, 'invite_not_found', 'gone'],
    [403, 'wrong_email', 'error'],
    [409, 'already_partner', 'sign_in_again'],
    [409, 'email_in_use', 'error'],
    [409, 'team_full', 'error'],
    [401, 'invalid_token', 'sign_in_again'],
    [401, 'onboarding_expired', 'sign_in_again'],
  ];
  for (const [status, code, kind] of cases) {
    const r = describeAcceptResponse(status, { success: false, code, error: 'server text' });
    assert.equal(r.kind, kind, code);
    assert.ok('message' in r && r.message && r.message !== 'server text', code);
  }
  assert.equal(describeAcceptResponse(401, {}).kind, 'sign_in_again');
  assert.equal(describeAcceptResponse(410, {}).kind, 'gone');
  assert.match((inviteErrorMessage('', 429) as { message: string }).message, /wait a minute/i);
  assert.deepEqual(describeAcceptResponse(418, { error: 'Odd' }), { kind: 'error', message: 'Odd' });
});

test('describeDeclineResponse: ok, and a gone invitation counts as declined', () => {
  assert.deepEqual(describeDeclineResponse(200, { success: true }), { kind: 'declined' });
  assert.deepEqual(describeDeclineResponse(404, { success: false, code: 'invite_not_found' }), { kind: 'declined' });
  assert.deepEqual(describeDeclineResponse(410, { success: false, code: 'invite_expired' }), { kind: 'declined' });
  assert.equal(describeDeclineResponse(401, { code: 'onboarding_expired' }).kind, 'sign_in_again');
  assert.equal(describeDeclineResponse(500, {}).kind, 'error');
});

test('withoutInvitation: the last one gone → register', () => {
  const list = parseInvitations(body);
  assert.deepEqual(withoutInvitation(list, 'i1'), { invites: [list[1]], next: 'stay' });
  assert.deepEqual(withoutInvitation([list[1]], 'i2'), { invites: [], next: 'register' });
});
