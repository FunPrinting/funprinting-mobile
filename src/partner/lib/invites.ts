/**
 * Team invitations, the invitee's side: sign-in says not_a_partner and lists the shops that invited this email;
 * the invitee accepts one (joins that shop's team) or declines it. Pure, no React Native imports (tested with
 * node --test); onboardingClient.ts does the I/O.
 *
 * Server (FunPrinting-Web):
 * - Sign-in, no shop: 403 { code: 'not_a_partner', onboardingToken, email, name, applyUrl,
 *     invites?: [{ id, shopName, invitedBy: string | null, expiresAt }] }   (absent on older servers)
 * - POST /api/partner/invites/accept  { id }  Authorization: Bearer <onboardingToken>
 *     200 { success: true, session }   (session = the partner sign-in success body)
 *     404 invite_not_found · 410 invite_expired · 403 wrong_email · 409 already_partner | email_in_use | team_full
 *     401 invalid_token | onboarding_expired
 * - POST /api/partner/invites/decline { id }  same bearer → { success: true }
 */
export const INVITE_ACCEPT_PATH = '/api/partner/invites/accept';
export const INVITE_DECLINE_PATH = '/api/partner/invites/decline';

export type Invitation = { id: string; shopName: string; invitedBy: string | null; expiresAt: string | null };

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The `invites` of a not_a_partner body; [] when absent (older server) or not understood. Drops entries without an id. */
export function parseInvitations(data: unknown): Invitation[] {
  const list = data && typeof data === 'object' ? (data as Record<string, unknown>).invites : undefined;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: Invitation[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const id = str(o.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, shopName: str(o.shopName) || 'a print shop', invitedBy: str(o.invitedBy) || null, expiresAt: str(o.expiresAt) || null });
  }
  return out;
}

/** "Ravi invited you to Sharma Xerox" / "The owner invited you to …" */
export function invitationTitle(inv: Pick<Invitation, 'invitedBy' | 'shopName'>): string {
  return `${inv.invitedBy || 'The owner'} invited you to ${inv.shopName}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** An ISO time → "12 Mar 2026" in the phone's time zone; '' when it is not a date. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function isPast(iso: string | null | undefined, now: number = Date.now()): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t <= now;
}

/** "Expires 12 Mar 2026", "Expired", or '' when the server sent no date. */
export function expiryLabel(expiresAt: string | null | undefined, expired = false, now: number = Date.now()): string {
  if (expired || isPast(expiresAt, now)) return 'Expired';
  const day = formatDay(expiresAt);
  return day ? `Expires ${day}` : '';
}

export const INVITE_EXPIRED = 'This invitation has expired. Ask the owner to send a new one.';

export type InviteOutcome =
  | { kind: 'ok'; session: unknown }
  /** Declined (no session). */
  | { kind: 'declined' }
  /** This invitation can't be used: drop its card and show the message. */
  | { kind: 'gone'; message: string }
  /** Keep the card; show the message. */
  | { kind: 'error'; message: string }
  /** The onboarding token is no good: back to sign-in with the message. */
  | { kind: 'sign_in_again'; message: string };

export function inviteErrorMessage(code: string, status: number, serverText = ''): InviteOutcome {
  switch (code) {
    case 'invite_not_found':
      return { kind: 'gone', message: 'This invitation is no longer available. The owner may have cancelled it.' };
    case 'invite_expired':
      return { kind: 'gone', message: INVITE_EXPIRED };
    case 'wrong_email':
      return { kind: 'error', message: 'This invitation was sent to a different email. Sign in with the email it was sent to.' };
    case 'already_partner':
      return { kind: 'sign_in_again', message: 'This account is already part of a print shop. Sign in again to open it.' };
    case 'email_in_use':
      return { kind: 'error', message: 'This email already belongs to another shop. Leave that shop first, or ask the owner to invite a different email.' };
    case 'team_full':
      return { kind: 'error', message: 'This shop’s team is full. Ask the owner to make room, then try again.' };
    case 'invalid_token':
    case 'onboarding_expired':
      return { kind: 'sign_in_again', message: 'Your sign-in took too long. Sign in again to see your invitations.' };
  }
  if (status === 401) return { kind: 'sign_in_again', message: 'Your sign-in took too long. Sign in again to see your invitations.' };
  if (status === 404) return { kind: 'gone', message: 'This invitation is no longer available. The owner may have cancelled it.' };
  if (status === 410) return { kind: 'gone', message: INVITE_EXPIRED };
  if (status === 429) return { kind: 'error', message: 'Too many tries. Wait a minute and try again.' };
  if (status >= 500) return { kind: 'error', message: 'FunPrinting could not answer right now. Please try again.' };
  return { kind: 'error', message: serverText || `Something went wrong (${status || 'no answer'}). Please try again.` };
}

function failure(status: number, data: unknown): InviteOutcome {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return inviteErrorMessage(str(d.code), status, str(d.error));
}

const succeeded = (status: number, data: unknown) => status >= 200 && status < 300 && (data as { success?: unknown } | null)?.success !== false;

/** The POST /api/partner/invites/accept answer. */
export function describeAcceptResponse(status: number, data: unknown): InviteOutcome {
  if (succeeded(status, data)) {
    const session = (data as { session?: unknown } | null)?.session;
    return session && typeof session === 'object' ? { kind: 'ok', session } : { kind: 'error', message: 'FunPrinting sent an unexpected answer. Please try again.' };
  }
  return failure(status, data);
}

/** The POST /api/partner/invites/decline answer. A gone/expired invite counts as declined (the card goes either way). */
export function describeDeclineResponse(status: number, data: unknown): InviteOutcome {
  if (succeeded(status, data)) return { kind: 'declined' };
  const r = failure(status, data);
  return r.kind === 'gone' ? { kind: 'declined' } : r;
}

/** The invitations after one is gone; `next` says where the screen goes. */
export function withoutInvitation(list: Invitation[], id: string): { invites: Invitation[]; next: 'stay' | 'register' } {
  const invites = list.filter((i) => i.id !== id);
  return { invites, next: invites.length ? 'stay' : 'register' };
}
