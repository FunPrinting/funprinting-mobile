/**
 * PKCE (RFC 7636, S256) and the sign-in redirect check. Pure: the random bytes and the
 * SHA-256 digest come from the caller (expo-crypto in the app, node:crypto in tests).
 */
import { base64ToBase64url, base64url, safeEqual } from '../../shared/encoding.ts';

export const REDIRECT_URI = 'funprinting://callback';

/** 32+ random bytes → a 43+ character verifier from the unreserved alphabet. */
export function verifierFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 32) throw new Error('A PKCE verifier needs at least 32 random bytes');
  return base64url(bytes);
}

/** S256 challenge from the base64 SHA-256 digest of the ASCII verifier. */
export function challengeFromDigest(sha256Base64: string): string {
  return base64ToBase64url(sha256Base64);
}

export function isValidVerifier(v: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(v);
}

export function buildAuthUrl(webBase: string, p: { challenge: string; state: string; redirectUri?: string }): string {
  const url = new URL(`${webBase.replace(/\/+$/, '')}/customer/app-auth`);
  url.searchParams.set('code_challenge', p.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', p.state);
  url.searchParams.set('redirect_uri', p.redirectUri ?? REDIRECT_URI);
  return url.toString();
}

export type CallbackCheck = { ok: true; code: string } | { ok: false; error: string };

/**
 * Checks the redirect funprinting://callback?code=…&state=…: it must be our redirect URI,
 * carry a code, and return exactly the state we sent (constant-time compare).
 */
export function checkCallback(redirectedUrl: string, expectedState: string, redirectUri = REDIRECT_URI): CallbackCheck {
  let url: URL;
  try {
    url = new URL(redirectedUrl);
  } catch {
    return { ok: false, error: 'The sign-in link was not valid.' };
  }
  const expected = new URL(redirectUri);
  const sameTarget = url.protocol === expected.protocol && url.host === expected.host && url.pathname.replace(/\/+$/, '') === expected.pathname.replace(/\/+$/, '');
  if (!sameTarget) return { ok: false, error: 'The sign-in link was not valid.' };
  const error = url.searchParams.get('error');
  if (error) return { ok: false, error: url.searchParams.get('error_description') || 'Sign-in was cancelled.' };
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  if (!expectedState || !safeEqual(state, expectedState)) return { ok: false, error: 'The sign-in link did not match this sign-in. Please try again.' };
  if (!code) return { ok: false, error: 'The sign-in link was not valid.' };
  return { ok: true, code };
}
