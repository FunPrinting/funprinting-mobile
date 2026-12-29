import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTokenManager, NotSignedInError, REFRESH_PATH, tokensFromResponse, type Tokens } from '../../src/shared/auth/tokens.ts';

const user = { id: 'u1', email: 'a@example.com', name: 'A' };

function setup(opts: { now?: number; respond: (body: any, n: number) => { status: number; data: any } | Promise<{ status: number; data: any }> }) {
  let clock = opts.now ?? 1_000_000;
  let saved: Tokens | null = null;
  const calls: { path: string; body: any }[] = [];
  const signedOut: string[] = [];
  const m = createTokenManager({
    storage: { load: async () => saved, save: async (t) => void (saved = t) },
    post: async (path, body) => {
      calls.push({ path, body });
      return opts.respond(body, calls.length);
    },
    now: () => clock,
    onSignedOut: (r) => signedOut.push(r),
  });
  return { m, calls, signedOut, getSaved: () => saved, tick: (ms: number) => (clock += ms), clock: () => clock };
}

const issued = (n: number) => ({ status: 200, data: { accessToken: `a${n}`, refreshToken: `r${n}`, expiresIn: 900, user } });

test('tokensFromResponse reads the contract and computes expiry', () => {
  const t = tokensFromResponse({ accessToken: 'a', refreshToken: 'r', expiresIn: 900, user }, 1000);
  assert.equal(t.accessExpiresAt, 1000 + 900_000);
  assert.equal(t.user.email, 'a@example.com');
  assert.throws(() => tokensFromResponse({ access_token: 'a' }, 0));
});

test('a fresh access token is used without refreshing', async () => {
  const s = setup({ respond: (_b, n) => issued(n) });
  await s.m.signedIn(tokensFromResponse(issued(0).data, s.clock()));
  assert.equal(await s.m.accessToken(), 'a0');
  assert.equal(s.calls.length, 0);
});

test('refresh is single-flight: concurrent callers share one request with the current refresh token', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const s = setup({
    respond: async (_b, n) => {
      await gate;
      return issued(n);
    },
  });
  await s.m.signedIn(tokensFromResponse(issued(0).data, s.clock()));
  s.tick(900_000 - 30_000); // inside the 60 s margin
  const all = Promise.all([s.m.accessToken(), s.m.accessToken(), s.m.refresh(), s.m.accessToken()]);
  release();
  assert.deepEqual(await all, ['a1', 'a1', 'a1', 'a1']);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.calls[0], { path: REFRESH_PATH, body: { refreshToken: 'r0' } });
  // The rotated refresh token is stored and used next time
  assert.equal(s.getSaved()?.refreshToken, 'r1');
  s.tick(900_000);
  assert.equal(await s.m.accessToken(), 'a2');
  assert.deepEqual(s.calls[1].body, { refreshToken: 'r1' });
});

test('a rejected refresh signs out and deletes the tokens', async () => {
  const s = setup({ respond: () => ({ status: 401, data: { error: 'invalid_grant' } }) });
  await s.m.signedIn(tokensFromResponse(issued(0).data, s.clock()));
  s.tick(900_000);
  await assert.rejects(Promise.all([s.m.accessToken(), s.m.accessToken()]), NotSignedInError);
  assert.equal(s.calls.length, 1);
  assert.equal(s.getSaved(), null);
  assert.equal(s.m.current(), null);
  assert.equal(s.signedOut.length, 1);
  await assert.rejects(s.m.accessToken(), NotSignedInError);
});

test('a server error or network failure during refresh keeps the session', async () => {
  let fail: 'server' | 'network' = 'server';
  const s = setup({
    respond: (_b, n) => {
      if (n === 1 && fail === 'server') return { status: 503, data: {} };
      if (n === 2) throw new TypeError('Network request failed');
      return issued(n);
    },
  });
  await s.m.signedIn(tokensFromResponse(issued(0).data, s.clock()));
  s.tick(900_000);
  await assert.rejects(s.m.accessToken(), /503/);
  fail = 'network';
  await assert.rejects(s.m.accessToken(), TypeError);
  assert.equal(s.signedOut.length, 0);
  assert.equal(s.getSaved()?.refreshToken, 'r0');
  assert.equal(await s.m.accessToken(), 'a3');
});

test('authorized() refreshes once after a 401 and retries with the new token', async () => {
  const s = setup({ respond: (_b, n) => issued(n) });
  await s.m.signedIn(tokensFromResponse(issued(0).data, s.clock()));
  const sent: string[] = [];
  const res = await s.m.authorized(async (token) => {
    sent.push(token);
    return { status: token === 'a0' ? 401 : 200 };
  });
  assert.equal(res.status, 200);
  assert.deepEqual(sent, ['a0', 'a1']);
});

test('restore loads saved tokens; without tokens calls fail with NotSignedInError', async () => {
  const s = setup({ respond: (_b, n) => issued(n) });
  assert.equal(await s.m.restore(), null);
  await assert.rejects(s.m.accessToken(), NotSignedInError);
  await assert.rejects(s.m.refresh(), NotSignedInError);
});
