/**
 * Shop team (owner + up to `limit` members) and shop rename. Pure, no React Native imports (tested with node --test);
 * teamClient.ts does the I/O.
 *
 * Server (FunPrinting-Web):
 * - GET    /api/partner/profile                 { success, partner, role: 'owner' | 'member' }
 * - POST   /api/partner/profile { businessName } owner; 400 { code: 'invalid_name', field: 'businessName', error }, 403 owner_only
 * - GET    /api/partner/team                     { team: { owner: { email, name }, members: [{ email, addedAt }],
 *                                                  invites: [{ email, invitedAt, expiresAt, expired }], limit, role } }
 *                                                  (invites only for the owner; members get []). The limit counts
 *                                                  members + pending invites.
 * - POST   /api/partner/team   { email }         owner → sends an invitation (adds nobody): 201 { team } new invite,
 *                                                  200 { team } resent (new link, new 7 days)
 * - DELETE /api/partner/team   { email }         owner removes a member or cancels an invite; a member may remove
 *                                                  only their own email (= leave) → { team }
 * - Errors { success: false, code, error }: 400 invalid_email | team_full, 403 owner_only, 404 not_member,
 *   409 already_member | email_in_use, 429.
 */
import { expiryLabel } from './invites.ts';
import { cleanText } from './onboarding.ts';
export const TEAM_PATH = '/api/partner/team';
export const PROFILE_PATH = '/api/partner/profile';
export const DEFAULT_TEAM_LIMIT = 5;
export const SHOP_NAME_MIN = 2;
export const SHOP_NAME_MAX = 80;
export const TEAM_EXPLANATION =
  'We email them an invitation. Once they accept, they sign in with that email (code or Google). They can manage orders and messages, but not payouts, the team or the shop name.';
export const OWNER_ONLY_PAYOUT = 'Only the owner can change the payout account';
// ── Roles ───────────────────────────────────────────────────────────────
export type Role = 'owner' | 'member';
/** The profile's role; null when the server does not say (an older server: everyone there is the owner). */
export function parseRole(data: unknown): Role | null {
  const r = data && typeof data === 'object' ? (data as Record<string, unknown>).role : undefined;
  return r === 'owner' || r === 'member' ? r : null;
}
/** Owner tools show unless the server said "member"; the server still enforces owner_only. */
export function canManage(role: Role | null | undefined): boolean {
  return role !== 'member';
}
// ── Email ───────────────────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}
export function validEmail(s: string): boolean {
  const e = normalizeEmail(s);
  return e.length <= 254 && EMAIL_RE.test(e);
}
// ── Team ────────────────────────────────────────────────────────────────
export type TeamMember = { email: string; addedAt: string | null };
export type TeamInvite = { email: string; invitedAt: string | null; expiresAt: string | null; expired: boolean };
export type Team = { owner: { email: string | null; name: string | null }; members: TeamMember[]; invites: TeamInvite[]; limit: number; role: Role | null };
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** The `team` of a team answer, or null when it is not one. */
export function parseTeam(data: unknown): Team | null {
  const t = data && typeof data === 'object' ? (data as Record<string, unknown>).team : undefined;
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  const owner = o.owner && typeof o.owner === 'object' ? (o.owner as Record<string, unknown>) : null;
  if (!owner) return null;
  const withEmail = (list: unknown) =>
    Array.isArray(list)
      ? list.map((m) => (m && typeof m === 'object' ? (m as Record<string, unknown>) : null)).filter((m): m is Record<string, unknown> => Boolean(m && str(m.email)))
      : [];
  const members = withEmail(o.members).map((m) => ({ email: str(m.email), addedAt: str(m.addedAt) || null }));
  const invites = withEmail(o.invites).map((i) => ({ email: str(i.email), invitedAt: str(i.invitedAt) || null, expiresAt: str(i.expiresAt) || null, expired: i.expired === true }));
  const limit = typeof o.limit === 'number' && o.limit > 0 ? Math.floor(o.limit) : DEFAULT_TEAM_LIMIT;
  return { owner: { email: str(owner.email) || null, name: str(owner.name) || null }, members, invites, limit, role: parseRole(o) };
}
type Counted = Pick<Team, 'members' | 'limit'> & { invites?: TeamInvite[] };
/** Members plus pending invitations (both count toward the limit). */
export function teamCount(team: Counted): number {
  return team.members.length + (team.invites?.length ?? 0);
}
/** "2 of 5" (members + pending invitations) */
export function teamCountLabel(team: Counted): string {
  return `${teamCount(team)} of ${team.limit}`;
}
export function teamFull(team: Counted): boolean {
  return teamCount(team) >= team.limit;
}
/** "Expires 12 Mar 2026" or "Expired" for a pending invitation. */
export function inviteStatusLabel(invite: TeamInvite, now: number = Date.now()): string {
  return expiryLabel(invite.expiresAt, invite.expired, now) || 'Pending';
}
/** After POST /api/partner/team: 201 = a new invitation, 200 = sent again. */
export function inviteSentMessage(email: string, status: number): string {
  return status === 200 ? `Invitation sent again to ${email}` : `Invitation sent to ${email}`;
}
export function hasInvite(team: Pick<Team, 'invites'> | null, email: string): boolean {
  return Boolean(team?.invites.some((i) => normalizeEmail(i.email) === normalizeEmail(email)));
}
export type AddCheck = { ok: true; email: string } | { ok: false; message: string };
/** Checks an email before POST /api/partner/team (the server checks again). */
export function checkAddMember(input: string, team: Team | null): AddCheck {
  const email = normalizeEmail(input);
  if (!email) return { ok: false, message: 'Enter an email address.' };
  if (!validEmail(email)) return { ok: false, message: teamErrorMessage('invalid_email', 400) };
  if (team) {
    if (team.owner.email && normalizeEmail(team.owner.email) === email) return { ok: false, message: 'That is the owner’s email.' };
    if (team.members.some((m) => normalizeEmail(m.email) === email)) return { ok: false, message: teamErrorMessage('already_member', 409) };
    // Inviting an email that already has an invitation resends it, so it does not need a free place
    if (hasInvite(team, email)) return { ok: true, email };
    if (teamFull(team)) return { ok: false, message: teamErrorMessage('team_full', 400) };
  }
  return { ok: true, email };
}
export function teamErrorMessage(code: string, status: number, serverText = ''): string {
  switch (code) {
    case 'invalid_email':
      return 'Enter a valid email address.';
    case 'team_full':
      return 'Your team is full. Remove someone or cancel an invitation to invite another person.';
    case 'owner_only':
      return 'Only the shop owner can change the team.';
    case 'not_member':
      return 'That person is not on this shop’s team or invited any more.';
    case 'already_member':
      return 'That person is already on your team.';
    case 'email_in_use':
      return 'That email already belongs to another shop. They need to leave it or use a different email.';
  }
  if (status === 429) return 'Too many changes. Wait a minute and try again.';
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.';
  return serverText || `Could not update the team (${status || 'no answer'}). Try again.`;
}
export type TeamOutcome = { ok: true; team: Team; status: number } | { ok: false; code: string; message: string };
export function describeTeamResponse(status: number, data: unknown): TeamOutcome {
  const ok = status >= 200 && status < 300 && (data as { success?: unknown } | null)?.success !== false;
  const team = ok ? parseTeam(data) : null;
  if (team) return { ok: true, team, status };
  const code = str((data as { code?: unknown } | null)?.code) || (ok ? 'bad_response' : `http_${status}`);
  return { ok: false, code, message: ok ? 'Could not read the team. Try again.' : teamErrorMessage(code, status, str((data as { error?: unknown } | null)?.error)) };
}
// ── Shop name ───────────────────────────────────────────────────────────
export type NameCheck = { ok: true; name: string } | { ok: false; message: string };
export function checkShopName(input: string): NameCheck {
  const name = cleanText(input);
  if (name.length < SHOP_NAME_MIN) return { ok: false, message: `Use at least ${SHOP_NAME_MIN} characters.` };
  if (name.length > SHOP_NAME_MAX) return { ok: false, message: `Use at most ${SHOP_NAME_MAX} characters.` };
  return { ok: true, name };
}
export type RenameOutcome = { ok: true; name: string } | { ok: false; code: string; message: string };
/** The POST /api/partner/profile answer to a rename; `sent` is used when the server echoes no name. */
export function describeRenameResponse(status: number, data: unknown, sent: string): RenameOutcome {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300 && d.success !== false) {
    const partner = d.partner && typeof d.partner === 'object' ? (d.partner as Record<string, unknown>) : {};
    return { ok: true, name: str(partner.businessName) || sent };
  }
  const code = str(d.code) || `http_${status}`;
  const serverText = str(d.error);
  if (code === 'invalid_name') return { ok: false, code, message: serverText || `Use ${SHOP_NAME_MIN} to ${SHOP_NAME_MAX} characters.` };
  if (code === 'owner_only') return { ok: false, code, message: 'Only the shop owner can rename the shop.' };
  if (status === 429) return { ok: false, code, message: 'Too many changes. Wait a minute and try again.' };
  return { ok: false, code, message: serverText || `Could not rename the shop (${status || 'no answer'}). Try again.` };
}
