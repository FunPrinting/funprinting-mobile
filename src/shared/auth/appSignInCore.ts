/**
 * App sign-in (email code, Google native, Google browser): the pure parts, no React Native imports
 * (tested with node --test). Server contract: FunPrinting-Web docs/APP_SIGNIN.md.
 *
 * - URL and state handling of the browser fallback (/api/mobile/auth/google/start → <scheme>://auth/callback).
 * - Server and native error codes → plain messages, plus whether the browser is worth offering.
 * - The success body → exactly the token object each app already stores (customer `fp.customer.session.v1`,
 *   partner `fp.session.v2`), so refresh and sign-out keep using the existing code and routes.
 */
import { safeEqual } from '../encoding.ts';
import { tokensFromResponse, type Tokens as CustomerTokens } from './tokens.ts';

export type AppKind = 'customer' | 'partner';

export const SEND_OTP_PATH = '/api/auth/send-otp';
export const VERIFY_OTP_PATH = '/api/mobile/auth/verify-otp';
export const GOOGLE_NATIVE_PATH = '/api/mobile/auth/google/native';
export const GOOGLE_START_PATH = '/api/mobile/auth/google/start';
export const GOOGLE_EXCHANGE_PATH = '/api/mobile/auth/google/exchange';

/** Exact redirect URIs the server allows in production (one per app, so neither app catches the other's sign-in). */
export const GOOGLE_REDIRECT_URI: Record<AppKind, string> = {
  customer: 'funprinting://auth/callback',
  partner: 'funprintingpartner://auth/callback',
};

export const RESEND_SECONDS = 30;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

/** Keeps digits only, at most 6 (pasted codes with spaces or dashes still work). */
export function cleanCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

export function isSixDigitCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

// ── Browser fallback ────────────────────────────────────────────────────

export function buildGoogleStartUrl(webBase: string, p: { app: AppKind; redirectUri: string; state: string }): string {
  if (p.state.length < 8) throw new Error('state must be at least 8 characters');
  const url = new URL(`${webBase.replace(/\/+$/, '')}${GOOGLE_START_PATH}`);
  url.searchParams.set('app', p.app);
  url.searchParams.set('redirect_uri', p.redirectUri);
  url.searchParams.set('state', p.state);
  return url.toString();
}

const CALLBACK_ERROR_TEXT: Record<string, string> = {
  login_required: 'Google sign-in was not completed. Please try again.',
  not_configured: 'Google sign-in is not set up on the server yet. Use an email code.',
  server_error: 'FunPrinting could not finish Google sign-in. Please try again, or use an email code.',
};

export type GoogleCallbackCheck = { ok: true; code: string } | { ok: false; error: string };

/**
 * Checks <scheme>://auth/callback?code=…&state=… (or ?error=…&state=…). The link must be our redirect URI and carry
 * exactly the state this sign-in generated (login CSRF); anything else is ignored with an error.
 */
export function checkGoogleCallback(redirectedUrl: string, expectedState: string, redirectUri: string): GoogleCallbackCheck {
  const invalid = { ok: false as const, error: 'The sign-in link was not valid. Please try again.' };
  let url: URL;
  let expected: URL;
  try {
    url = new URL(redirectedUrl);
    expected = new URL(redirectUri);
  } catch {
    return invalid;
  }
  const strip = (p: string) => p.replace(/\/+$/, '');
  if (url.protocol !== expected.protocol || url.host !== expected.host || strip(url.pathname) !== strip(expected.pathname)) return invalid;
  const state = url.searchParams.get('state') ?? '';
  if (!expectedState || !safeEqual(state, expectedState)) {
    return { ok: false, error: 'The sign-in link did not match this sign-in. Please try again.' };
  }
  const error = url.searchParams.get('error');
  if (error) return { ok: false, error: CALLBACK_ERROR_TEXT[error] ?? 'Google sign-in could not be completed. Please try again.' };
  const code = url.searchParams.get('code') ?? '';
  if (!code) return invalid;
  return { ok: true, code };
}

// ── Errors ──────────────────────────────────────────────────────────────

export type SignInMethod = 'otp' | 'google-native' | 'google-browser';

export type SignInError = {
  code: string;
  message: string;
  /** Partner app: path on the website to open (register the shop, or its dashboard while pending). */
  applyPath?: '/partner' | '/partner/dashboard';
  /** Native Google failed in a way the browser flow may not: offer "Use the browser instead". */
  offerBrowser?: boolean;
  /**
   * not_a_partner only: the server body, so the partner app can start in-app registration when it carries an
   * onboardingToken (src/partner/lib/onboarding.ts parseNotAPartner). Memory only; never stored or logged.
   */
  details?: Record<string, unknown>;
};

function retryText(seconds: unknown): string {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return 'a few minutes';
  if (s < 90) return `${Math.ceil(s)} seconds`;
  return `${Math.ceil(s / 60)} minutes`;
}

/** A failed response from send-otp, verify-otp, google/native or google/exchange → what to show. */
export function describeSignInError(status: number, data: any, method: SignInMethod): SignInError {
  const code: string = typeof data?.code === 'string' ? data.code : status === 429 ? 'rate_limited' : `http_${status}`;
  const serverText: string | undefined = typeof data?.error === 'string' && data.error.trim() ? data.error : undefined;
  const google = method !== 'otp';
  switch (code) {
    case 'not_a_partner':
      return {
        code,
        applyPath: '/partner',
        message: 'This account has no print shop on FunPrinting yet. Register your shop on the website, then sign in here.',
        ...(data && typeof data === 'object' ? { details: data as Record<string, unknown> } : {}),
      };
    case 'partner_pending_approval':
      return { code, applyPath: '/partner/dashboard', message: 'Your shop is waiting for approval. You can sign in here once FunPrinting has approved it.' };
    case 'partner_inactive':
      return { code, message: 'This shop has been deactivated. Contact FunPrinting support.' };
    case 'upgrade_required':
      return { code, message: 'This version of the app is too old. Update the app, then sign in.' };
    case 'invalid_otp': {
      const left = Number(data?.attemptsLeft);
      return { code, message: Number.isFinite(left) && left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right.' };
    }
    case 'otp_expired':
      return { code, message: 'This code has expired or was already used. Request a new code.' };
    case 'too_many_attempts':
      return { code, message: 'Too many wrong tries. Request a new code.' };
    case 'rate_limited':
      return { code, message: `Too many tries. Wait ${retryText(data?.retryAfter)} and try again.` };
    case 'invalid_code':
      return { code, message: 'The Google sign-in took too long or was already used. Please try again.' };
    case 'not_configured':
      return { code, message: google ? 'Google sign-in is not set up on the server yet. Use an email code.' : 'Email codes are not available right now. Try Google, or try again later.' };
    case 'wrong_audience':
      return { code, offerBrowser: true, message: 'Google sign-in in the app is not set up correctly (wrong Google client). Use the browser or an email code for now.' };
    case 'keys_unavailable':
      return { code, offerBrowser: true, message: 'Google could not be reached to check your sign-in. Try again, use the browser, or use an email code.' };
    case 'invalid':
      return { code, offerBrowser: true, message: 'Google sign-in could not be verified. Try again, or use the browser.' };
    case 'expired':
      return { code, message: 'Google sign-in took too long. Please try again.' };
    case 'email_not_verified':
      return { code, message: 'Your Google account email is not verified with Google. Use an email code instead.' };
    case 'invalid_request':
      return { code, message: serverText ?? 'Check your details and try again.' };
    case 'server_error':
      return { code, message: 'FunPrinting could not sign you in right now. Please try again.' };
    default:
      if (status >= 500) return { code, message: serverText ?? 'FunPrinting could not sign you in right now. Please try again.' };
      return { code, message: serverText ?? (method === 'otp' ? 'Could not sign in with this code. Please try again.' : 'Google sign-in failed. Please try again.') };
  }
}

/** Native SDK error codes (react-native-nitro-google-signin statusCodes) → text. All of them offer the browser. */
export function describeNativeGoogleError(code: string): SignInError {
  switch (code) {
    case 'DEVELOPER_ERROR':
      return { code, offerBrowser: true, message: 'Google sign-in is not set up for this app yet (Android client, package name or SHA-1 in Google Cloud). Use the browser or an email code for now.' };
    case 'ONE_TAP_START_FAILED':
      return { code, offerBrowser: true, message: 'Google could not start sign-in on this phone. Try again, or use the browser.' };
    case 'IN_PROGRESS':
      return { code, offerBrowser: true, message: 'Google sign-in is already open. Finish or close it, then try again.' };
    case 'NO_ID_TOKEN':
      return { code, offerBrowser: true, message: 'Google did not return a sign-in token. Try again, or use the browser.' };
    default:
      return { code, offerBrowser: true, message: 'Google sign-in failed on this phone. Try again, or use the browser.' };
  }
}

export const OFFLINE_ERROR: SignInError = { code: 'offline', message: 'Could not reach FunPrinting. Check your internet connection.' };

/** Website link for applyPath (only our own fixed paths, never a URL taken from the response). */
export function applyLink(webBase: string, path: NonNullable<SignInError['applyPath']>): string {
  return `${webBase.replace(/\/+$/, '')}${path}`;
}

// ── Success body → stored session ───────────────────────────────────────

export function isSuccessBody(data: any): boolean {
  return Boolean(data && data.success !== false && typeof (data.accessToken ?? data.access_token) === 'string' && typeof (data.refreshToken ?? data.refresh_token) === 'string');
}

/** Customer app: the same object the PKCE sign-in stores (tokens.ts), so refresh keeps working. */
export function customerTokensFromSignIn(data: any, now: number): CustomerTokens {
  return tokensFromResponse(data, now);
}

/** What the partner app stores under fp.session.v2 (src/partner/lib/session.ts). */
export type PartnerTokens = {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt?: number;
  deviceId: string;
  partnerId: string;
  /** The signed-in person's email (app sign-in bodies carry `user`); used to leave a shop's team. */
  email?: string;
};

/** Partner app: reads the snake_case fields the partner token endpoint returns, falling back to camelCase. */
export function partnerTokensFromSignIn(data: any, now: number): PartnerTokens {
  const pick = (snake: string, camel: string) => (data?.[snake] ?? data?.[camel]) as unknown;
  const accessToken = pick('access_token', 'accessToken');
  const refreshToken = pick('refresh_token', 'refreshToken');
  const deviceId = pick('device_id', 'deviceId');
  const partnerId = pick('partner_id', 'partnerId');
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string' || typeof deviceId !== 'string' || typeof partnerId !== 'string') {
    throw new Error('Unexpected sign-in response');
  }
  const expiresIn = Math.max(60, Number(pick('expires_in', 'expiresIn')) || 900);
  const refreshAt = pick('refresh_token_expires_at', 'refreshTokenExpiresAt');
  const refreshMs = typeof refreshAt === 'string' || typeof refreshAt === 'number' ? new Date(refreshAt).getTime() : NaN;
  return {
    accessToken,
    accessExpiresAt: now + expiresIn * 1000,
    refreshToken,
    refreshExpiresAt: Number.isFinite(refreshMs) ? refreshMs : undefined,
    deviceId,
    partnerId,
    ...(typeof data?.user?.email === 'string' && data.user.email.trim() ? { email: data.user.email.trim().toLowerCase() } : {}),
  };
}
