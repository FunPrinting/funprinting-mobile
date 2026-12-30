/**
 * App sign-in for both apps (FunPrinting-Web docs/APP_SIGNIN.md), modelled on CampusFleet's google-signin.ts / auth.ts.
 *
 *   Email code:      POST /api/auth/send-otp { email, purpose: 'app_signin' }
 *                    POST /api/mobile/auth/verify-otp { email, otp, app, platform, deviceName, appVersion }
 *   Google, native:  Android account picker (Credential Manager, react-native-nitro-google-signin) → ID token
 *                    → POST /api/mobile/auth/google/native { idToken, app, platform, deviceName, appVersion }
 *   Google, browser: GET /api/mobile/auth/google/start?app&redirect_uri&state in an auth session
 *                    → <scheme>://auth/callback?code&state → POST /api/mobile/auth/google/exchange
 *
 * Every method returns the app's existing tokens; storeSession() saves them through that app's session module
 * (customer src/customer/lib/session.ts, partner src/partner/lib/session.ts), so refresh and sign-out are unchanged.
 *
 * Rule (as in CampusFleet): the browser opens on its own only when the native picker cannot run at all (iOS, no
 * native module in this build, no Play services). After the user has seen Google's picker, a failure is shown with
 * the reason, and the screen offers "Use the browser instead" as an explicit choice.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { fetchWeb, resolveReachableWebUrl, setActiveWebUrl } from '../config';
import { base64url } from '../encoding';
import {
  buildGoogleStartUrl,
  checkGoogleCallback,
  describeNativeGoogleError,
  describeSignInError,
  GOOGLE_EXCHANGE_PATH,
  GOOGLE_NATIVE_PATH,
  GOOGLE_REDIRECT_URI,
  isSuccessBody,
  normalizeEmail,
  OFFLINE_ERROR,
  SEND_OTP_PATH,
  VERIFY_OTP_PATH,
  type AppKind,
  type SignInError,
  type SignInMethod,
} from './appSignInCore';

export type { AppKind, SignInError };

const TIMEOUT_MS = 20_000;
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
/** The web OAuth client the server checks as the ID token audience (app.config.ts extra.googleWebClientId). */
const FALLBACK_WEB_CLIENT_ID = '200965617243-a0b1g7ocf607o2tg1p7uq6bt8k0flfs5.apps.googleusercontent.com';

export type SignInResult = { ok: true } | { ok: false; cancelled?: boolean; error?: SignInError };

export type GoogleOutcome =
  | { kind: 'signed-in' }
  | { kind: 'cancelled' }
  /** The native picker cannot run here (iOS, no module, no Play services): use the browser. */
  | { kind: 'unavailable'; reason: string }
  /** Failed after the picker or on the server: show `error`; if `error.offerBrowser`, offer the browser. */
  | { kind: 'error'; error: SignInError };

export function googleWebClientId(): string {
  const v = Constants.expoConfig?.extra?.googleWebClientId;
  return typeof v === 'string' && /\.apps\.googleusercontent\.com$/.test(v) ? v : FALLBACK_WEB_CLIENT_ID;
}

function deviceFields() {
  return {
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    deviceName: (Constants.deviceName || `${Platform.OS === 'ios' ? 'iPhone' : 'Android'} phone`).slice(0, 100),
    appVersion: APP_VERSION.slice(0, 40),
  };
}

/** POST without retrying on another host once any server answered (see src/shared/config.ts). Network errors throw. */
async function postJson(path: string, body: unknown): Promise<{ status: number; data: any }> {
  const res = await fetchWeb(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Platform': Platform.OS, 'X-App-Version': APP_VERSION },
    body: JSON.stringify(body),
    timeoutMs: TIMEOUT_MS,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** Saves a success body through the app's own session module (required lazily: the other app's module never runs). */
export async function storeSession(app: AppKind, data: unknown): Promise<void> {
  if (app === 'partner') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: the customer app never runs the partner module
    const { signedInWith } = require('../../partner/lib/session') as typeof import('../../partner/lib/session');
    await signedInWith(data);
  } else {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: the partner app never runs the customer module
    const { signedInWith } = require('../../customer/lib/session') as typeof import('../../customer/lib/session');
    await signedInWith(data);
  }
}

/** A sign-in POST → stored session, or a coded error. */
async function signInPost(app: AppKind, method: SignInMethod, path: string, body: object): Promise<SignInResult> {
  let status: number;
  let data: any;
  try {
    ({ status, data } = await postJson(path, { ...body, app, ...deviceFields() }));
  } catch {
    return { ok: false, error: OFFLINE_ERROR };
  }
  if (status < 200 || status >= 300 || !isSuccessBody(data)) return { ok: false, error: describeSignInError(status, data, method) };
  try {
    await storeSession(app, data);
  } catch {
    return { ok: false, error: { code: 'bad_response', message: 'FunPrinting sent an unexpected answer. Please try again.' } };
  }
  return { ok: true };
}

// ── Email code ──────────────────────────────────────────────────────────

export async function sendCode(email: string): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  try {
    const { status, data } = await postJson(SEND_OTP_PATH, { email: normalizeEmail(email), purpose: 'app_signin' });
    if (status >= 200 && status < 300 && data?.success !== false) return { ok: true };
    return { ok: false, error: describeSignInError(status, data, 'otp') };
  } catch {
    return { ok: false, error: OFFLINE_ERROR };
  }
}

export function verifyCode(app: AppKind, email: string, code: string): Promise<SignInResult> {
  return signInPost(app, 'otp', VERIFY_OTP_PATH, { email: normalizeEmail(email), otp: code.trim() });
}

// ── Google, native (Android) ────────────────────────────────────────────

type NativeModule = typeof import('react-native-nitro-google-signin');
let configuredFor: string | null = null;

function loadNative(): NativeModule | null {
  if (Platform.OS !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: not linked on iOS, may be missing in a build
    return require('react-native-nitro-google-signin') as NativeModule;
  } catch {
    return null;
  }
}

export async function googleNative(app: AppKind): Promise<GoogleOutcome> {
  const g = loadNative();
  if (!g) return { kind: 'unavailable', reason: Platform.OS === 'android' ? 'no_native_module' : 'ios' };
  const webClientId = googleWebClientId();
  try {
    if (configuredFor !== webClientId) {
      g.GoogleOneTapSignIn.configure({ webClientId });
      configuredFor = webClientId;
    }
    await g.GoogleOneTapSignIn.checkPlayServices(false);
  } catch {
    // Before any Google UI: no native module in this build, or no Play services. The browser can still work.
    return { kind: 'unavailable', reason: 'play_services_or_module' };
  }

  let idToken: string;
  try {
    const res = await g.GoogleOneTapSignIn.presentExplicitSignIn();
    if (g.isCancelledResponse(res)) return { kind: 'cancelled' };
    if (!g.isSuccessResponse(res) || !res.data.idToken) return { kind: 'error', error: describeNativeGoogleError('NO_ID_TOKEN') };
    idToken = res.data.idToken;
  } catch (e) {
    const code = g.isErrorWithCode(e) ? String(e.code) : 'UNKNOWN';
    if (code === g.statusCodes.SIGN_IN_CANCELLED) return { kind: 'cancelled' };
    return { kind: 'error', error: describeNativeGoogleError(code) };
  } finally {
    // Our own tokens are used from here; clear Google's local state so the picker shows next time.
    void g.GoogleOneTapSignIn.signOut().catch(() => undefined);
  }

  const r = await signInPost(app, 'google-native', GOOGLE_NATIVE_PATH, { idToken });
  if (r.ok) return { kind: 'signed-in' };
  return { kind: 'error', error: r.error ?? describeSignInError(0, {}, 'google-native') };
}

// ── Google, browser ─────────────────────────────────────────────────────

function redirectUri(app: AppKind): string {
  // Expo Go uses exp:// links (the server accepts them outside production only)
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient ? Linking.createURL('auth/callback') : GOOGLE_REDIRECT_URI[app];
}

export async function googleBrowser(app: AppKind): Promise<SignInResult> {
  const state = base64url(Crypto.getRandomBytes(24));
  const redirect = redirectUri(app);
  // /start sets a cookie in the browser and the code is bound to the server; exchange on the same host
  const webBase = await resolveReachableWebUrl();
  const url = buildGoogleStartUrl(webBase, { app, redirectUri: redirect, state });
  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(url, redirect);
  } catch {
    return { ok: false, error: { code: 'browser', message: 'Could not open the browser to sign in.' } };
  }
  if (result.type !== 'success') return { ok: false, cancelled: true };
  const check = checkGoogleCallback(result.url, state, redirect);
  if (!check.ok) return { ok: false, error: { code: 'callback', message: check.error } };
  // The exchange goes to the host that started the sign-in (other calls may have switched hosts meanwhile)
  setActiveWebUrl(webBase);
  return signInPost(app, 'google-browser', GOOGLE_EXCHANGE_PATH, { code: check.code, redirectUri: redirect });
}

/**
 * "Continue with Google": native picker on Android; the browser when the picker cannot run (and always on iOS).
 * Errors after the picker are returned to the screen, which offers googleBrowser() as an explicit choice.
 */
export async function continueWithGoogle(app: AppKind): Promise<GoogleOutcome> {
  const outcome = await googleNative(app);
  if (outcome.kind !== 'unavailable') return outcome;
  const r = await googleBrowser(app);
  if (r.ok) return { kind: 'signed-in' };
  if (r.cancelled) return { kind: 'cancelled' };
  return { kind: 'error', error: r.error ?? describeSignInError(0, {}, 'google-browser') };
}
