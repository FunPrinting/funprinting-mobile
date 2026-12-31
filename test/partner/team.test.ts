import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canManage,
  checkAddMember,
  checkShopName,
  describeRenameResponse,
  describeTeamResponse,
  hasInvite,
  inviteSentMessage,
  inviteStatusLabel,
  TEAM_EXPLANATION,
  teamCount,
  normalizeEmail,
  parseRole,
  parseTeam,
  teamCountLabel,
  teamErrorMessage,
  teamFull,
  validEmail,
} from '../../src/partner/lib/team.ts';

const team = {
  team: {
    owner: { email: 'owner@shop.in', name: 'Ravi' },
    members: [{ email: 'asha@shop.in', addedAt: '2026-01-02T00:00:00.000Z' }],
    limit: 5,
    role: 'owner',
  },
};

test('parseRole and canManage: unknown role (older server) keeps owner tools', () => {
  assert.equal(parseRole({ success: true, partner: {}, role: 'owner' }), 'owner');
  assert.equal(parseRole({ role: 'member' }), 'member');
  assert.equal(parseRole({ role: 'admin' }), null);
  assert.equal(parseRole(null), null);
  assert.equal(canManage('owner'), true);
  assert.equal(canManage(null), true);
  assert.equal(canManage('member'), false);
});

test('email: trims, lowercases, validates', () => {
  assert.equal(normalizeEmail('  Asha@Shop.IN '), 'asha@shop.in');
  assert.equal(validEmail(' a@b.in '), true);
  assert.equal(validEmail('a@b'), false);
  assert.equal(validEmail('a b@c.in'), false);
  assert.equal(validEmail(''), false);
});

test('parseTeam: reads the server shape, drops bad members, defaults the limit', () => {
  assert.deepEqual(parseTeam(team), {
    owner: { email: 'owner@shop.in', name: 'Ravi' },
    members: [{ email: 'asha@shop.in', addedAt: '2026-01-02T00:00:00.000Z' }],
    invites: [],
    limit: 5,
    role: 'owner',
  });
  const t = parseTeam({ team: { owner: { email: 'o@x.in' }, members: [{ email: '' }, null, { email: 'm@x.in' }] } });
  assert.deepEqual(t, { owner: { email: 'o@x.in', name: null }, members: [{ email: 'm@x.in', addedAt: null }], invites: [], limit: 5, role: null });
  assert.deepEqual(parseTeam({ team: { owner: { email: null, name: null }, members: [] } })?.owner, { email: null, name: null });
  assert.equal(parseTeam({ team: { members: [] } }), null);
  assert.equal(parseTeam({}), null);
});

test('count label and full', () => {
  const t = parseTeam(team)!;
  assert.equal(teamCountLabel(t), '1 of 5');
  assert.equal(teamFull(t), false);
  assert.equal(teamFull({ members: Array(5).fill({ email: 'x', addedAt: null }), limit: 5 }), true);
});

test('checkAddMember: empty, invalid, owner, duplicate, full, ok', () => {
  const t = parseTeam(team)!;
  assert.equal(checkAddMember('  ', t).ok, false);
  assert.deepEqual(checkAddMember('nope', t), { ok: false, message: 'Enter a valid email address.' });
  assert.equal(checkAddMember('OWNER@shop.in', t).ok, false);
  assert.deepEqual(checkAddMember(' Asha@Shop.in', t), { ok: false, message: 'That person is already on your team.' });
  const full = { ...t, members: Array.from({ length: 5 }, (_, i) => ({ email: `m${i}@x.in`, addedAt: null })) };
  assert.equal(checkAddMember('new@x.in', full).ok, false);
  assert.deepEqual(checkAddMember(' New@X.in ', t), { ok: true, email: 'new@x.in' });
});

test('describeTeamResponse: 201 with team, every error code', () => {
  const ok = describeTeamResponse(201, team);
  assert.equal(ok.ok, true);
  assert.ok(ok.ok && ok.status === 201);
  for (const [status, code] of [
    [400, 'invalid_email'],
    [400, 'team_full'],
    [403, 'owner_only'],
    [404, 'not_member'],
    [409, 'already_member'],
    [409, 'email_in_use'],
  ] as const) {
    const r = describeTeamResponse(status, { success: false, code, error: 'x' });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.code, code);
      assert.equal(r.message, teamErrorMessage(code, status));
      assert.notEqual(r.message, 'x');
    }
  }
  const limited = describeTeamResponse(429, { success: false, error: 'Too many' });
  assert.ok(!limited.ok && /wait a minute/i.test(limited.message));
  const odd = describeTeamResponse(500, { success: false, code: 'boom', error: 'Server says no' });
  assert.ok(!odd.ok && odd.message === 'Server says no');
  const bad = describeTeamResponse(200, { success: true });
  assert.ok(!bad.ok && bad.code === 'bad_response');
});

test('checkShopName: 2–80 characters after collapsing spaces', () => {
  assert.deepEqual(checkShopName('  Sharma   Prints '), { ok: true, name: 'Sharma Prints' });
  assert.equal(checkShopName(' a ').ok, false);
  assert.equal(checkShopName('ab').ok, true);
  assert.equal(checkShopName('x'.repeat(80)).ok, true);
  assert.equal(checkShopName('x'.repeat(81)).ok, false);
});

test('describeRenameResponse: server name, echo fallback, invalid_name text, owner_only', () => {
  assert.deepEqual(describeRenameResponse(200, { success: true, partner: { businessName: 'New Name' } }, 'sent'), { ok: true, name: 'New Name' });
  assert.deepEqual(describeRenameResponse(200, { success: true }, 'Sent Name'), { ok: true, name: 'Sent Name' });
  assert.deepEqual(describeRenameResponse(400, { success: false, code: 'invalid_name', field: 'businessName', error: 'Name too short' }, 'a'), {
    ok: false,
    code: 'invalid_name',
    message: 'Name too short',
  });
  const owner = describeRenameResponse(403, { success: false, code: 'owner_only', error: 'Forbidden' }, 'a');
  assert.ok(!owner.ok && owner.message === 'Only the shop owner can rename the shop.');
});

const invited = {
  team: {
    ...team.team,
    invites: [
      { email: 'New@Shop.in', invitedAt: '2026-03-01T12:00:00.000Z', expiresAt: '2026-03-08T12:00:00.000Z', expired: false },
      { email: 'old@shop.in', invitedAt: '2026-01-01T12:00:00.000Z', expiresAt: '2026-01-08T12:00:00.000Z', expired: true },
      { email: '' },
      null,
    ],
  },
};
test('parseTeam: pending invitations; missing invites (member or older server) → []', () => {
  const t = parseTeam(invited)!;
  assert.deepEqual(t.invites, [
    { email: 'New@Shop.in', invitedAt: '2026-03-01T12:00:00.000Z', expiresAt: '2026-03-08T12:00:00.000Z', expired: false },
    { email: 'old@shop.in', invitedAt: '2026-01-01T12:00:00.000Z', expiresAt: '2026-01-08T12:00:00.000Z', expired: true },
  ]);
  assert.deepEqual(parseTeam({ team: { ...team.team, invites: 'x' } })!.invites, []);
});
test('count: members + pending invitations toward the limit', () => {
  const t = parseTeam(invited)!;
  assert.equal(teamCount(t), 3);
  assert.equal(teamCountLabel(t), '3 of 5');
  assert.equal(teamFull({ ...t, limit: 3 }), true);
  assert.equal(teamFull({ members: [], invites: [], limit: 5 }), false);
});
test('inviteStatusLabel: expires date, expired by flag or by time', () => {
  const now = Date.parse('2026-03-02T00:00:00.000Z');
  const [fresh, old] = parseTeam(invited)!.invites;
  assert.equal(inviteStatusLabel(fresh, now), 'Expires 8 Mar 2026');
  assert.equal(inviteStatusLabel(old, now), 'Expired');
  assert.equal(inviteStatusLabel({ ...fresh, expired: false }, Date.parse('2026-04-01T00:00:00.000Z')), 'Expired');
  assert.equal(inviteStatusLabel({ ...fresh, expiresAt: null }, now), 'Pending');
});
test('checkAddMember: a pending email is a resend, even when the team is full', () => {
  const t = parseTeam(invited)!;
  assert.equal(hasInvite(t, ' new@shop.IN'), true);
  assert.equal(hasInvite(t, 'other@shop.in'), false);
  const full = { ...t, limit: 3 };
  assert.deepEqual(checkAddMember('NEW@shop.in', full), { ok: true, email: 'new@shop.in' });
  assert.deepEqual(checkAddMember('other@shop.in', full), { ok: false, message: teamErrorMessage('team_full', 400) });
  assert.match(teamErrorMessage('team_full', 400), /cancel an invitation/);
});
test('inviteSentMessage: 201 new, 200 resent; explanation text', () => {
  assert.equal(inviteSentMessage('a@b.in', 201), 'Invitation sent to a@b.in');
  assert.equal(inviteSentMessage('a@b.in', 200), 'Invitation sent again to a@b.in');
  assert.ok(TEAM_EXPLANATION.startsWith('We email them an invitation. Once they accept'));
});
