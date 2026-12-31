/**
 * Customer sign-in (browser + PKCE), token storage and API calls.
 *
 * Contract (FunPrinting-Web customer device auth):
 *   ${WEB}/customer/app-auth?code_challenge&code_challenge_method=S256&state&redirect_uri=funprinting://callback
 *   → funprinting://callback?code&state
 *   POST /api/customer/device-auth/token   { code, code_verifier, deviceName, platform, appVersion }
 *   POST /api/customer/device-auth/refresh { refreshToken }     (rotating)
 *     → { accessToken, refreshToken, expiresIn: 900, user: { id, email, name } }
 *   POST /api/customer/device-auth/logout  (bearer)
 *   GET  /api/customer/me                  (bearer)
 *   POST /api/account/delete { confirm: 'DELETE' } (bearer) → 200 { success: true }; then signed out here
 *
 * Email code and Google sign-in (src/shared/auth/appSignIn.ts, FunPrinting-Web docs/APP_SIGNIN.md) return the
 * same tokens; they are stored here through signedInWith(), under the same key, so refresh is unchanged.
 *
 * Tokens live in SecureStore (Keychain / Android Keystore), this device only.
 * Refresh logic is in tokens.ts (single-flight, sign-out when the server rejects it).
 */
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { fetchWeb, resolveReachableWebUrl } from '../../shared/config';
import { base64url } from '../../shared/encoding';
import { buildAuthUrl, challengeFromDigest, checkCallback, REDIRECT_URI, verifierFromBytes } from './pkce';
import { createStore } from '../../shared/store';
import { createTokenManager, NotSignedInError, TOKEN_PATH, tokensFromResponse, type CustomerUser, type Tokens } from '../../shared/auth/tokens';
import { customerTokensFromSignIn } from '../../shared/auth/appSignInCore';
import type { SignInTarget } from '../../shared/auth/appSignIn';
import { ACCOUNT_DELETE_PATH, accountDeleteBody, describeDeleteResponse, NO_CONNECTION, type DeleteOutcome } from '../../shared/lib/accountDeletion';

export { NotSignedInError };

const KEY = 'fp.customer.session.v1';
const STORE_OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const TIMEOUT_MS = 20_000;
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

export type SessionState = { status: 'loading' | 'signed-out' | 'signed-in'; user?: CustomerUser; message?: string };
export const sessionStore = createStore<SessionState>({ status: 'loading' });

async function postJson(path: string, body: unknown) {
  const res = await fetchWeb(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION },
    body: JSON.stringify(body),
    timeoutMs: TIMEOUT_MS,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const tokens = createTokenManager({
  storage: {
    async load() {
      const raw = await SecureStore.getItemAsync(KEY, STORE_OPTS);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    },
    async save(next) {
      if (next) await SecureStore.setItemAsync(KEY, JSON.stringify(next), STORE_OPTS);
      else await SecureStore.deleteItemAsync(KEY, STORE_OPTS).catch(() => undefined);
    },
  },
  post: postJson,
  onSignedOut: (reason) => sessionStore.set({ status: 'signed-out', user: undefined, message: reason }),
});

export async function restore() {
  const saved = await tokens.restore();
  sessionStore.set(saved ? { status: 'signed-in', user: saved.user, message: undefined } : { status: 'signed-out' });
}

export type SignInResult = { ok: true } | { ok: false; error?: string };

export async function signIn(): Promise<SignInResult> {
  const verifier = verifierFromBytes(Crypto.getRandomBytes(48));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  const state = base64url(Crypto.getRandomBytes(24));
  const webBase = await resolveReachableWebUrl();
  const url = buildAuthUrl(webBase, { challenge: challengeFromDigest(digest), state });
  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(url, REDIRECT_URI);
  } catch {
    return { ok: false, error: 'Could not open the browser to sign in.' };
  }
  if (result.type !== 'success') return { ok: false };
  const check = checkCallback(result.url, state);
  if (!check.ok) return { ok: false, error: check.error };
  try {
    const { status, data } = await postJson(TOKEN_PATH, {
      code: check.code,
      code_verifier: verifier,
      deviceName: (Constants.deviceName || `${Platform.OS === 'ios' ? 'iPhone' : 'Android'} phone`).slice(0, 100),
      platform: Platform.OS,
      appVersion: APP_VERSION,
    });
    if (status < 200 || status >= 300) return { ok: false, error: data?.error_description || data?.error || 'Sign-in failed. Please try again.' };
    const next = tokensFromResponse(data, Date.now());
    await tokens.signedIn(next);
    sessionStore.set({ status: 'signed-in', user: next.user, message: undefined });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach FunPrinting. Check your internet connection.' };
  }
}

/** Stores the success body of an app sign-in (email code or Google) as this app's session. Throws on a bad body. */
export async function signedInWith(data: unknown) {
  const next = customerTokensFromSignIn(data, Date.now());
  await tokens.signedIn(next);
  sessionStore.set({ status: 'signed-in', user: next.user, message: undefined });
}

/** For the sign-in screens (src/shared/components/SignInPanel.tsx). */
export const signInTarget: SignInTarget = { app: 'customer', store: signedInWith };

const beforeSignOut = new Set<() => Promise<void>>();

/** Runs while the session is still valid at sign-out (e.g. removing this phone's push token). */
export function onBeforeSignOut(fn: () => Promise<void>) {
  beforeSignOut.add(fn);
  return () => {
    beforeSignOut.delete(fn);
  };
}

export async function signOut() {
  if (!tokens.current()) return;
  await Promise.allSettled([...beforeSignOut].map((fn) => fn()));
  try {
    await api('/api/customer/device-auth/logout', { method: 'POST', timeoutMs: 5000 });
  } catch {
    // Offline: sign out on this phone anyway
  }
  await tokens.end('Signed out.');
}

/** POST /api/account/delete; on success the session ends on this phone (the server has revoked it already). */
export async function deleteAccount(): Promise<DeleteOutcome> {
  let r: DeleteOutcome;
  try {
    const res = await api(ACCOUNT_DELETE_PATH, { method: 'POST', body: accountDeleteBody(), timeoutMs: 30_000 });
    r = describeDeleteResponse(res.status, res.data);
  } catch (err) {
    if (err instanceof NotSignedInError) return { ok: false, code: 'unauthorized', message: 'Your sign-in has ended. Sign in again, then try again.' };
    return { ok: false, code: 'offline', message: NO_CONNECTION };
  }
  if (r.ok) await tokens.end('Your account was deleted.');
  return r;
}
export function currentUser(): CustomerUser | undefined {
  return tokens.current()?.user;
}

export async function accessToken(): Promise<string> {
  return tokens.accessToken();
}

export type ApiResult<T = any> = { ok: boolean; status: number; data: T };

/** Customer API call with the access token; refreshes once on 401. Network errors throw. */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<ApiResult<T>> {
  return tokens.authorized(async (token) => {
    const res = await fetchWeb(path, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-App-Platform': Platform.OS,
        'X-App-Version': APP_VERSION,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      timeoutMs: init.timeoutMs ?? TIMEOUT_MS,
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  });
}

/** Public (no sign-in) GET. */
export async function publicGet<T = any>(path: string, timeoutMs = TIMEOUT_MS): Promise<ApiResult<T>> {
  const res = await fetchWeb(path, { method: 'GET', headers: { 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION }, timeoutMs });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

/** Refreshes the name and email shown on the account screen. */
export async function refreshMe() {
  const res = await api<{ user?: CustomerUser } & Partial<CustomerUser>>('/api/customer/me');
  const user = res.data?.user ?? (res.data?.email ? (res.data as CustomerUser) : undefined);
  if (res.ok && user) sessionStore.set({ user: { id: user.id, email: user.email, name: user.name } });
  return res;
}
