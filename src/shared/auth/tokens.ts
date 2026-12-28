/**
 * Customer token lifecycle, independent of React Native (tested with node --test).
 *
 * - Access tokens last 15 minutes (expiresIn 900); they are refreshed a minute before
 *   expiry and once after a 401.
 * - The refresh token rotates on every use, so refreshes are single-flight: concurrent
 *   callers share one request; a second request would present a token that is already spent.
 * - A refresh the server rejects (400/401/403) ends the session (tokens deleted, listeners
 *   told). Network errors and 5xx keep the session so a later call can try again.
 */

export type CustomerUser = { id: string; email: string; name?: string | null };

export type Tokens = {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  user: CustomerUser;
};

export type TokenStorage = {
  load(): Promise<Tokens | null>;
  save(tokens: Tokens | null): Promise<void>;
};

export type PostJson = (path: string, body: unknown) => Promise<{ status: number; data: any }>;

export class NotSignedInError extends Error {
  constructor(message = 'Not signed in') {
    super(message);
    this.name = 'NotSignedInError';
  }
}

export const REFRESH_MARGIN_MS = 60_000;
export const TOKEN_PATH = '/api/customer/device-auth/token';
export const REFRESH_PATH = '/api/customer/device-auth/refresh';

export function tokensFromResponse(data: any, now: number): Tokens {
  if (!data || typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string' || !data.user || typeof data.user.email !== 'string') {
    throw new Error('Unexpected sign-in response');
  }
  const expiresIn = Math.max(60, Number(data.expiresIn) || 900);
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    accessExpiresAt: now + expiresIn * 1000,
    user: { id: String(data.user.id ?? ''), email: data.user.email, name: data.user.name ?? null },
  };
}

export function createTokenManager(deps: { storage: TokenStorage; post: PostJson; now?: () => number; onSignedOut?: (reason: string) => void }) {
  const now = deps.now ?? Date.now;
  let tokens: Tokens | null = null;
  let refreshing: Promise<string> | null = null;

  async function set(next: Tokens | null) {
    tokens = next;
    await deps.storage.save(next);
  }

  async function end(reason: string) {
    await set(null).catch(() => undefined);
    deps.onSignedOut?.(reason);
  }

  async function doRefresh(): Promise<string> {
    if (!tokens) throw new NotSignedInError();
    const sent = tokens.refreshToken;
    const { status, data } = await deps.post(REFRESH_PATH, { refreshToken: sent });
    if (status >= 200 && status < 300) {
      const next = tokensFromResponse(data, now());
      await set(next);
      return next.accessToken;
    }
    if (status === 400 || status === 401 || status === 403) {
      await end(typeof data?.error_description === 'string' ? data.error_description : 'Your session has ended. Please sign in again.');
      throw new NotSignedInError();
    }
    throw new Error(`Could not refresh sign-in (${status})`);
  }

  /** Single-flight refresh: callers during a refresh share its result. */
  function refresh(): Promise<string> {
    if (!tokens) return Promise.reject(new NotSignedInError());
    if (!refreshing) refreshing = doRefresh().finally(() => (refreshing = null));
    return refreshing;
  }

  async function accessToken(): Promise<string> {
    if (!tokens) throw new NotSignedInError();
    if (refreshing) return refreshing;
    if (tokens.accessExpiresAt - now() > REFRESH_MARGIN_MS) return tokens.accessToken;
    return refresh();
  }

  return {
    async restore(): Promise<Tokens | null> {
      try {
        tokens = await deps.storage.load();
      } catch {
        tokens = null;
      }
      return tokens;
    },
    async signedIn(next: Tokens) {
      await set(next);
    },
    current: () => tokens,
    refresh,
    accessToken,
    /** Sends with the access token; on 401 refreshes once and retries. */
    async authorized<T>(send: (token: string) => Promise<T & { status: number }>): Promise<T & { status: number }> {
      let result = await send(await accessToken());
      if (result.status === 401 && tokens) result = await send(await refresh());
      return result;
    },
    end,
  };
}

export type TokenManager = ReturnType<typeof createTokenManager>;
