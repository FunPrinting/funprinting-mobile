/**
 * In-app shop registration and payout details: network and state around the pure rules in onboarding.ts.
 *
 * - onboardingStore: the not_a_partner ticket (memory only) and whether the register screens are showing. The root
 *   layout keeps the register stack on screen while `active`, even after register() has signed the partner in, so
 *   the payout and done steps can run with the new session.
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
import { api, onSignedOut, sessionStore, signedInWith } from './session';
import type { ApiCall } from '../../shared/api';
import { createStore } from '../../shared/store';
import { noteProfile } from './teamClient';

const TIMEOUT_MS = 20_000;
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

// ── Register flow ───────────────────────────────────────────────────────

type OnboardingState = { active: boolean; ticket: OnboardingTicket | null; shop: ShopDetailsInput | null };
export const onboardingStore = createStore<OnboardingState>({ active: false, ticket: null, shop: null });

export function startOnboarding(ticket: OnboardingTicket) {
  onboardingStore.set({ active: true, ticket, shop: null });
}

/** Leaves the register screens (to the tabs when signed in, otherwise to sign-in). */
export function finishOnboarding() {
  onboardingStore.set({ active: false, ticket: null, shop: null });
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
