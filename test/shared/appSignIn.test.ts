import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLink,
  buildGoogleStartUrl,
  checkGoogleCallback,
  cleanCode,
  customerTokensFromSignIn,
  describeNativeGoogleError,
  describeSignInError,
  GOOGLE_REDIRECT_URI,
  isSixDigitCode,
  isSuccessBody,
  isValidEmail,
  normalizeEmail,
  partnerTokensFromSignIn,
} from '../../src/shared/auth/appSignInCore.ts';

const NOW = 1_750_000_000_000;

// Success bodies as documented in FunPrinting-Web docs/APP_SIGNIN.md
const CUSTOMER_BODY = {
  success: true,
  app: 'customer',
  accessToken: 'cust.jwt',
  tokenType: 'Bearer',
  expiresIn: 900,
  refreshToken: 'cust-refresh',
  refreshTokenExpiresAt: '2025-07-01T10:00:00.000Z',
  deviceId: 'cdev_1',
  user: { id: 'u1', email: 'a@b.com', name: 'Asha' },
};
const PARTNER_BODY = {
  success: true,
  app: 'partner',
  accessToken: 'part.jwt',
  tokenType: 'Bearer',
  expiresIn: 900,
  refreshToken: 'part-refresh',
  refreshTokenExpiresAt: '2025-07-01T10:00:00.000Z',
  deviceId: 'dev_1',
  partnerId: 'p1',
  user: { id: 'u1', email: 'a@b.com', name: 'Asha' },
  access_token: 'part.jwt',
  token_type: 'Bearer',
  expires_in: 900,
  refresh_token: 'part-refresh',
  refresh_token_expires_at: '2025-07-01T10:00:00.000Z',
  device_id: 'dev_1',
  partner_id: 'p1',
};

test('redirect URIs are the exact ones the server allows', () => {
  assert.equal(GOOGLE_REDIRECT_URI.customer, 'funprinting://auth/callback');
  assert.equal(GOOGLE_REDIRECT_URI.partner, 'funprintingpartner://auth/callback');
});

test('email and code helpers', () => {
  assert.equal(normalizeEmail('  A@B.Com '), 'a@b.com');
  assert.ok(isValidEmail(' a@b.co '));
  assert.ok(!isValidEmail('a@b'));
  assert.ok(!isValidEmail('a b@c.com'));
  assert.equal(cleanCode('12 34-56 7'), '123456');
  assert.ok(isSixDigitCode('012345'));
  assert.ok(!isSixDigitCode('12345'));
});

test('Google start URL carries app, redirect_uri and state', () => {
  const u = new URL(buildGoogleStartUrl('https://funprintingstore.vercel.app/', { app: 'partner', redirectUri: GOOGLE_REDIRECT_URI.partner, state: 'abcdefgh123' }));
  assert.equal(u.origin + u.pathname, 'https://funprintingstore.vercel.app/api/mobile/auth/google/start');
  assert.equal(u.searchParams.get('app'), 'partner');
  assert.equal(u.searchParams.get('redirect_uri'), 'funprintingpartner://auth/callback');
  assert.equal(u.searchParams.get('state'), 'abcdefgh123');
  assert.throws(() => buildGoogleStartUrl('https://x', { app: 'customer', redirectUri: 'funprinting://auth/callback', state: 'short' }));
});

test('callback: code with the matching state is accepted', () => {
  const r = checkGoogleCallback('funprinting://auth/callback?code=c0de&state=st4te-1234', 'st4te-1234', GOOGLE_REDIRECT_URI.customer);
  assert.deepEqual(r, { ok: true, code: 'c0de' });
});

test('callback: wrong or missing state, wrong target, missing code are refused', () => {
  const ru = GOOGLE_REDIRECT_URI.customer;
  assert.equal(checkGoogleCallback('funprinting://auth/callback?code=c&state=other', 'st4te-1234', ru).ok, false);
  assert.equal(checkGoogleCallback('funprinting://auth/callback?code=c', 'st4te-1234', ru).ok, false);
  assert.equal(checkGoogleCallback('funprinting://auth/callback?code=c&state=', '', ru).ok, false);
  assert.equal(checkGoogleCallback('funprintingpartner://auth/callback?code=c&state=st4te-1234', 'st4te-1234', ru).ok, false);
  assert.equal(checkGoogleCallback('funprinting://callback?code=c&state=st4te-1234', 'st4te-1234', ru).ok, false);
  assert.equal(checkGoogleCallback('funprinting://auth/callback?state=st4te-1234', 'st4te-1234', ru).ok, false);
  assert.equal(checkGoogleCallback('not a url', 'st4te-1234', ru).ok, false);
});

test('callback: server errors with our state become plain messages; with another state they are ignored', () => {
  const ru = GOOGLE_REDIRECT_URI.partner;
  const r = checkGoogleCallback('funprintingpartner://auth/callback?error=not_configured&state=st4te-1234', 'st4te-1234', ru);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /not set up/);
  const forged = checkGoogleCallback('funprintingpartner://auth/callback?error=login_required&state=x', 'st4te-1234', ru);
  assert.match((forged as { error: string }).error, /did not match/);
});

test('Expo Go redirect (exp://host/--/auth/callback) is checked the same way', () => {
  const ru = 'exp://192.168.1.5:8081/--/auth/callback';
  assert.deepEqual(checkGoogleCallback(`${ru}?code=k&state=st4te-1234`, 'st4te-1234', ru), { ok: true, code: 'k' });
});

test('partner errors: not_a_partner links to /partner, pending approval to the dashboard', () => {
  const a = describeSignInError(403, { success: false, code: 'not_a_partner', error: 'x', applyUrl: 'https://evil.example' }, 'google-native');
  assert.equal(a.code, 'not_a_partner');
  assert.equal(a.applyPath, '/partner');
  assert.ok(!a.offerBrowser);
  assert.equal(applyLink('https://funprintingstore.vercel.app/', a.applyPath!), 'https://funprintingstore.vercel.app/partner');
  const p = describeSignInError(403, { code: 'partner_pending_approval' }, 'otp');
  assert.equal(p.applyPath, '/partner/dashboard');
  assert.match(p.message, /waiting for approval/);
  assert.match(describeSignInError(426, { code: 'upgrade_required' }, 'otp').message, /Update the app/);
});

test('not_a_partner keeps the server body (onboarding token) for the partner app; other errors do not', () => {
  const body = { success: false, code: 'not_a_partner', error: 'x', applyUrl: '/partner', onboardingToken: 'tok', email: 'a@b.in', name: null };
  const a = describeSignInError(403, body, 'otp');
  assert.equal(a.details?.onboardingToken, 'tok');
  assert.equal(a.applyPath, '/partner');
  assert.equal(describeSignInError(403, { code: 'partner_pending_approval', onboardingToken: 'tok' }, 'otp').details, undefined);
});
test('Google server codes: browser offered only where it can help', () => {
  for (const c of ['wrong_audience', 'invalid', 'keys_unavailable']) assert.equal(describeSignInError(401, { code: c }, 'google-native').offerBrowser, true, c);
  for (const c of ['expired', 'email_not_verified', 'not_configured', 'not_a_partner']) assert.ok(!describeSignInError(401, { code: c }, 'google-native').offerBrowser, c);
  assert.match(describeSignInError(503, { code: 'not_configured' }, 'google-native').message, /email code/);
  assert.match(describeSignInError(503, { code: 'not_configured' }, 'otp').message, /Email codes are not available/);
});

test('email code errors', () => {
  assert.equal(describeSignInError(401, { code: 'invalid_otp', attemptsLeft: 3 }, 'otp').message, 'That code is not right. 3 tries left.');
  assert.equal(describeSignInError(401, { code: 'invalid_otp', attemptsLeft: 1 }, 'otp').message, 'That code is not right. 1 try left.');
  assert.match(describeSignInError(401, { code: 'otp_expired' }, 'otp').message, /Request a new code/);
  assert.match(describeSignInError(429, { code: 'too_many_attempts' }, 'otp').message, /Too many wrong tries/);
  assert.equal(describeSignInError(429, { success: false, error: 'slow down', retryAfter: 120 }, 'otp').message, 'Too many tries. Wait 2 minutes and try again.');
  assert.equal(describeSignInError(400, { error: 'Invalid email' }, 'otp').message, 'Invalid email');
  assert.match(describeSignInError(500, {}, 'otp').message, /right now/);
  assert.match(describeSignInError(401, { code: 'invalid_code' }, 'google-browser').message, /took too long/);
});

test('native SDK errors all offer the browser', () => {
  for (const c of ['DEVELOPER_ERROR', 'ONE_TAP_START_FAILED', 'IN_PROGRESS', 'NO_ID_TOKEN', 'SOMETHING_NEW']) {
    const e = describeNativeGoogleError(c);
    assert.equal(e.offerBrowser, true);
    assert.equal(e.code, c);
  }
  assert.match(describeNativeGoogleError('DEVELOPER_ERROR').message, /SHA-1/);
});

test('success body detection', () => {
  assert.ok(isSuccessBody(CUSTOMER_BODY));
  assert.ok(isSuccessBody(PARTNER_BODY));
  assert.ok(!isSuccessBody({ success: false, code: 'invalid_otp' }));
  assert.ok(!isSuccessBody({ success: true }));
});

test('customer body → the same tokens object the PKCE sign-in stores', () => {
  assert.deepEqual(customerTokensFromSignIn(CUSTOMER_BODY, NOW), {
    accessToken: 'cust.jwt',
    refreshToken: 'cust-refresh',
    accessExpiresAt: NOW + 900_000,
    user: { id: 'u1', email: 'a@b.com', name: 'Asha' },
  });
  assert.throws(() => customerTokensFromSignIn({ accessToken: 'a', refreshToken: 'r' }, NOW));
});

test('partner body → the fp.session.v2 object the partner refresh code expects', () => {
  assert.deepEqual(partnerTokensFromSignIn(PARTNER_BODY, NOW), {
    accessToken: 'part.jwt',
    accessExpiresAt: NOW + 900_000,
    refreshToken: 'part-refresh',
    refreshExpiresAt: Date.parse('2025-07-01T10:00:00.000Z'),
    deviceId: 'dev_1',
    partnerId: 'p1',
    email: 'a@b.com',
  });
  assert.equal(partnerTokensFromSignIn({ ...PARTNER_BODY, user: undefined }, NOW).email, undefined);
  // camelCase only still works; missing ids are refused
  const camel = Object.fromEntries(Object.entries(PARTNER_BODY).filter(([k]) => !k.includes('_')));
  assert.equal(partnerTokensFromSignIn(camel, NOW).partnerId, 'p1');
  assert.throws(() => partnerTokensFromSignIn({ ...camel, partnerId: undefined }, NOW));
  assert.equal(partnerTokensFromSignIn({ ...PARTNER_BODY, refresh_token_expires_at: undefined, refreshTokenExpiresAt: undefined }, NOW).refreshExpiresAt, undefined);
});
