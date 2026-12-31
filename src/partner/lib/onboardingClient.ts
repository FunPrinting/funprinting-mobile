/**
 * In-app shop registration and payout details: network and state around the pure rules in onboarding.ts.
 *
 * - onboardingStore: the not_a_partner ticket (memory only) and whether the register screens are showing. The root
 *   layout keeps the register stack on screen while `active`, even after register() has signed the partner in, so
 *   the payout and done steps can run with the new session. With team invitations (`invites`, invites.ts) it shows
 *   the invitations screen first while `choosing`; accepting one signs in to that shop's team.
 * - payoutStore: the server's masked payout (never the raw values), shared by the Jobs banner and Settings.
 * - shopStatusStore: whether the shop is still waiting for approval (GET /api/partner/profile → partner.isActive);
 *   the same answer feeds profileStore (role, shop name) in teamClient.ts.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { fetchWeb } from './config';
import {
  describePayoutResponse,
  describeRegisterResponse,
  NO_CONNECTION,
  PAYOUT_PATH,
  REGISTER_PATH,
  type OnboardingTicket,
  type PayoutBody,
  type PayoutInfo,
  type PayoutOutcome,
  type RegisterBody,
  type RegisterOutcome,
  type ShopDetailsInput,
} from './onboarding';
import { describeAcceptResponse, describeDeclineResponse, INVITE_ACCEPT_PATH, INVITE_DECLINE_PATH, withoutInvitation, type Invitation, type InviteOutcome } from './invites';
import { api, onSignedOut, sessionStore, signedInWith } from './session';
import type { ApiCall } from '../../shared/api';
import { createStore } from '../../shared/store';
import { noteProfile } from './teamClient';

const TIMEOUT_MS = 20_000;
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

// ── Register flow ───────────────────────────────────────────────────────

type OnboardingState = {
  active: boolean;
  ticket: OnboardingTicket | null;
  shop: ShopDetailsInput | null;
  /** Team invitations for this email (from not_a_partner). */
  invites: Invitation[];
  /** The invitations screen is showing (instead of the register stack). */
  choosing: boolean;
};
export const onboardingStore = createStore<OnboardingState>({ active: false, ticket: null, shop: null, invites: [], choosing: false });

export function startOnboarding(ticket: OnboardingTicket, invites: Invitation[] = []) {
  onboardingStore.set({ active: true, ticket, shop: null, invites, choosing: invites.length > 0 });
}

/** Leaves the register screens (to the tabs when signed in, otherwise to sign-in). */
export function finishOnboarding() {
  onboardingStore.set({ active: false, ticket: null, shop: null, invites: [], choosing: false });
}

/** From the invitations screen to the register stack. */
export function registerInstead() {
  onboardingStore.set({ choosing: false });
}

/** From the register stack back to the invitations (while there are any). */
export function showInvitations() {
  if (onboardingStore.get().invites.length) onboardingStore.set({ choosing: true });
}

/** Back to sign-in, with `message` shown there. */
export function cancelOnboarding(message?: string) {
  finishOnboarding();
  if (message && sessionStore.get().status !== 'signed-in') sessionStore.set({ message });
}

export function saveShopStep(shop: ShopDetailsInput) {
  onboardingStore.set({ shop });
}

/** POST /api/partner/register with the onboarding token; on success stores the session exactly like a sign-in. */
export async function registerShop(body: RegisterBody): Promise<RegisterOutcome> {
  const token = onboardingStore.get().ticket?.token;
  if (!token) return { kind: 'token_expired', message: 'Sign in again to register your shop.' };
  let outcome: RegisterOutcome;
  try {
    const res = await fetchWeb(REGISTER_PATH, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION },
      body: JSON.stringify(body),
      timeoutMs: TIMEOUT_MS,
    });
    const data = await res.json().catch(() => ({}));
    outcome = describeRegisterResponse(res.status, data);
  } catch {
    return { kind: 'error', message: NO_CONNECTION };
  }
  if (outcome.kind === 'ok') {
    try {
      await signedInWith(outcome.session);
    } catch {
      return { kind: 'error', message: 'Your shop was registered, but signing in failed. Sign in again to open it.' };
    }
    // The token has done its job; keep nothing but the session
    onboardingStore.set({ ticket: null });
    shopStatusStore.set({ pendingApproval: true });
    payoutStore.set({ loaded: true, payout: null });
  }
  return outcome;
}

// ── Team invitations ────────────────────────────────────────────────────

async function inviteCall(path: string, id: string): Promise<{ status: number; data: unknown } | null> {
  const token = onboardingStore.get().ticket?.token;
  if (!token) return { status: 401, data: { code: 'invalid_token' } };
  try {
    const res = await fetchWeb(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION },
      body: JSON.stringify({ id }),
      timeoutMs: TIMEOUT_MS,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return null;
  }
}

/** The onboarding token is no good any more: end onboarding and show the message on sign-in. */
function backToSignIn(r: InviteOutcome) {
  if (r.kind === 'sign_in_again') cancelOnboarding(r.message);
}

/**
 * POST /api/partner/invites/accept with the onboarding token. On success the session is stored exactly like a
 * sign-in or register (signedInWith), and the root layout opens the tabs of the shop that sent the invitation.
 * A gone or expired invitation loses its card.
 */
export async function acceptInvitation(id: string): Promise<InviteOutcome> {
  const res = await inviteCall(INVITE_ACCEPT_PATH, id);
  if (!res) return { kind: 'error', message: NO_CONNECTION };
  const r = describeAcceptResponse(res.status, res.data);
  if (r.kind === 'ok') {
    try {
      await signedInWith(r.session);
    } catch {
      const failed: InviteOutcome = { kind: 'sign_in_again', message: 'You joined the shop, but signing in failed. Sign in again to open it.' };
      backToSignIn(failed);
      return failed;
    }
    // The token has done its job; keep nothing but the session
    finishOnboarding();
  } else if (r.kind === 'gone') {
    onboardingStore.set({ invites: withoutInvitation(onboardingStore.get().invites, id).invites });
  }
  backToSignIn(r);
  return r;
}

/** POST /api/partner/invites/decline; the card goes, and with none left the register stack shows. */
export async function declineInvitation(id: string): Promise<InviteOutcome> {
  const res = await inviteCall(INVITE_DECLINE_PATH, id);
  if (!res) return { kind: 'error', message: NO_CONNECTION };
  const r = describeDeclineResponse(res.status, res.data);
  if (r.kind === 'declined') {
    const { invites, next } = withoutInvitation(onboardingStore.get().invites, id);
    onboardingStore.set({ invites, choosing: next === 'stay' });
  }
  backToSignIn(r);
  return r;
}

/** Unauthenticated GET for the public geocoder routes, used before the partner has a session. */
export const publicGet: ApiCall = async (path, init = {}) => {
  const res = await fetchWeb(path, {
    method: init.method ?? 'GET',
    headers: { 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION },
    timeoutMs: init.timeoutMs ?? TIMEOUT_MS,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
};

// ── Payout ──────────────────────────────────────────────────────────────

type PayoutState = { loaded: boolean; payout: PayoutInfo | null; error?: string };
export const payoutStore = createStore<PayoutState>({ loaded: false, payout: null });

export async function loadPayout(): Promise<void> {
  try {
    const res = await api(PAYOUT_PATH);
    const r = describePayoutResponse(res.status, res.data);
    if (r.ok) payoutStore.set({ loaded: true, payout: r.payout, error: undefined });
    // 404 / not understood: an older server without payouts; show nothing rather than a false "no payout" banner
    else payoutStore.set({ error: r.message });
  } catch {
    payoutStore.set({ error: NO_CONNECTION });
  }
}

/** POST /api/partner/payout. The body is sent and dropped; only the masked answer is kept. */
export async function savePayout(body: PayoutBody): Promise<PayoutOutcome> {
  try {
    const res = await api(PAYOUT_PATH, { method: 'POST', body });
    const r = describePayoutResponse(res.status, res.data);
    if (r.ok) payoutStore.set({ loaded: true, payout: r.payout, error: undefined });
    return r;
  } catch {
    return { ok: false, code: 'offline', message: NO_CONNECTION };
  }
}

// ── Approval ────────────────────────────────────────────────────────────

export const shopStatusStore = createStore<{ pendingApproval?: boolean }>({});

export async function loadShopStatus(): Promise<void> {
  try {
    const res = await api<{ partner?: { isActive?: boolean } | null }>('/api/partner/profile');
    if (res.ok) noteProfile(res.data);
    const active = res.ok ? res.data?.partner?.isActive : undefined;
    if (typeof active === 'boolean') shopStatusStore.set({ pendingApproval: !active });
  } catch {
    // keep what we had
  }
}

onSignedOut(() => {
  payoutStore.set({ loaded: false, payout: null, error: undefined });
  shopStatusStore.set({ pendingApproval: undefined });
});
