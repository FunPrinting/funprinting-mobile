/**
 * Team, shop name, role and deletion: network and state around the pure rules in team.ts and
 * src/shared/lib/accountDeletion.ts.
 *
 * - profileStore: this person's role ('owner' | 'member', null = the server did not say) and the shop name, from
 *   GET /api/partner/profile (loaded by loadShopStatus in onboardingClient.ts and by loadProfile here).
 * - teamStore: the last GET/POST/DELETE /api/partner/team answer.
 */
import { releaseCurrent } from './printStation';
import { api, onSignedOut, signOutLocally } from './session';
import {
  ACCOUNT_DELETE_PATH,
  accountDeleteBody,
  describeDeleteResponse,
  NO_CONNECTION,
  SHOP_DELETE_PATH,
  shopDeleteBody,
  type DeleteOutcome,
} from '../../shared/lib/accountDeletion';
import { createStore } from '../../shared/store';
import { describeRenameResponse, describeTeamResponse, parseRole, PROFILE_PATH, TEAM_PATH, type RenameOutcome, type Role, type Team, type TeamOutcome } from './team';
type ProfileState = { loaded: boolean; role: Role | null; businessName: string | null };
export const profileStore = createStore<ProfileState>({ loaded: false, role: null, businessName: null });
/** Records role and shop name from a GET /api/partner/profile body. */
export function noteProfile(data: unknown) {
  const partner = (data as { partner?: { businessName?: unknown } } | null)?.partner;
  const name = typeof partner?.businessName === 'string' && partner.businessName.trim() ? partner.businessName.trim() : null;
  profileStore.set({ loaded: true, role: parseRole(data), businessName: name });
}
export async function loadProfile(): Promise<void> {
  try {
    const res = await api(PROFILE_PATH);
    if (res.ok) noteProfile(res.data);
  } catch {
    // keep what we had
  }
}
export async function renameShop(name: string): Promise<RenameOutcome> {
  try {
    const res = await api(PROFILE_PATH, { method: 'POST', body: { businessName: name } });
    const r = describeRenameResponse(res.status, res.data, name);
    if (r.ok) profileStore.set({ businessName: r.name });
    return r;
  } catch {
    return { ok: false, code: 'offline', message: NO_CONNECTION };
  }
}
// ── Team ────────────────────────────────────────────────────────────────
type TeamState = { team: Team | null; error?: string };
export const teamStore = createStore<TeamState>({ team: null });
async function teamCall(method: 'GET' | 'POST' | 'DELETE', email?: string): Promise<TeamOutcome> {
  try {
    const res = await api(TEAM_PATH, email !== undefined ? { method, body: { email } } : { method });
    const r = describeTeamResponse(res.status, res.data);
    if (r.ok) {
      teamStore.set({ team: r.team, error: undefined });
      if (r.team.role) profileStore.set({ role: r.team.role });
    }
    return r;
  } catch {
    return { ok: false, code: 'offline', message: NO_CONNECTION };
  }
}
export async function loadTeam(): Promise<void> {
  const r = await teamCall('GET');
  if (!r.ok) teamStore.set({ error: r.message });
}
/** Sends an invitation (201), or sends it again with a new link and 7 days when the email already had one (200). */
export const inviteMember = (email: string) => teamCall('POST', email);
/** Removes a member, or cancels a pending invitation. */
export const removeMember = (email: string) => teamCall('DELETE', email);
/** A member removes their own email, then this phone signs out. */
export async function leaveShop(ownEmail: string): Promise<TeamOutcome> {
  const r = await teamCall('DELETE', ownEmail);
  if (r.ok) await endHere('You left the shop. Sign in again to use your own shop, if you have one.');
  return r;
}
// ── Deletion ────────────────────────────────────────────────────────────
async function endHere(message: string) {
  await releaseCurrent().catch(() => undefined);
  await signOutLocally(message);
}
async function deleteCall(path: string, body: { confirm: string }, after: string): Promise<DeleteOutcome> {
  let r: DeleteOutcome;
  try {
    const res = await api(path, { method: 'POST', body, timeoutMs: 30_000 });
    r = describeDeleteResponse(res.status, res.data);
  } catch {
    return { ok: false, code: 'offline', message: NO_CONNECTION };
  }
  if (r.ok) await endHere(after);
  return r;
}
export const deleteShop = (shopName: string) =>
  deleteCall(SHOP_DELETE_PATH, shopDeleteBody(shopName), 'Your shop was deleted. You can still sign in to the FunPrinting app as a customer.');
export const deleteAccount = () => deleteCall(ACCOUNT_DELETE_PATH, accountDeleteBody(), 'Your account was deleted.');
onSignedOut(() => {
  profileStore.set({ loaded: false, role: null, businessName: null });
  teamStore.set({ team: null, error: undefined });
});
