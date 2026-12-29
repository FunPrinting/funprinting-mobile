import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildAuthUrl, challengeFromDigest, checkCallback, isValidVerifier, REDIRECT_URI, verifierFromBytes } from '../../src/customer/lib/pkce.ts';

// RFC 7636 Appendix B
const RFC_BYTES = new Uint8Array([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121]);
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const sha256b64 = (s: string) => createHash('sha256').update(s, 'ascii').digest('base64');

test('RFC 7636 test vector: verifier from the random octets and its S256 challenge', () => {
  const verifier = verifierFromBytes(RFC_BYTES);
  assert.equal(verifier, RFC_VERIFIER);
  assert.equal(challengeFromDigest(sha256b64(verifier)), RFC_CHALLENGE);
  assert.ok(isValidVerifier(verifier));
});

test('verifiers from 48 random bytes are 64 unreserved characters; short input is refused', () => {
  const v = verifierFromBytes(new Uint8Array(48).map((_, i) => (i * 37) & 255));
  assert.equal(v.length, 64);
  assert.ok(isValidVerifier(v));
  assert.ok(!/[+/=]/.test(v));
  assert.throws(() => verifierFromBytes(new Uint8Array(16)));
});

test('auth URL carries the challenge, method, state and redirect', () => {
  const u = new URL(buildAuthUrl('https://funprintingstore.vercel.app/', { challenge: RFC_CHALLENGE, state: 'st4te' }));
  assert.equal(u.origin + u.pathname, 'https://funprintingstore.vercel.app/customer/app-auth');
  assert.equal(u.searchParams.get('code_challenge'), RFC_CHALLENGE);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('state'), 'st4te');
  assert.equal(u.searchParams.get('redirect_uri'), REDIRECT_URI);
});

test('callback state check', () => {
  assert.deepEqual(checkCallback('funprinting://callback?code=abc&state=xyz', 'xyz'), { ok: true, code: 'abc' });
  assert.equal(checkCallback('funprinting://callback?code=abc&state=xyZ', 'xyz').ok, false);
  assert.equal(checkCallback('funprinting://callback?code=abc', 'xyz').ok, false);
  assert.equal(checkCallback('funprinting://callback?code=abc&state=', '').ok, false);
  assert.equal(checkCallback('funprinting://callback?state=xyz', 'xyz').ok, false);
  // A different app's scheme or path is not our redirect
  assert.equal(checkCallback('evil://callback?code=abc&state=xyz', 'xyz').ok, false);
  assert.equal(checkCallback('funprinting://other?code=abc&state=xyz', 'xyz').ok, false);
  const denied = checkCallback('funprinting://callback?error=access_denied&error_description=Cancelled&state=xyz', 'xyz');
  assert.deepEqual(denied, { ok: false, error: 'Cancelled' });
  assert.equal(checkCallback('not a url', 'xyz').ok, false);
});
