/**
 * Telling the server which Expo push token belongs to this signed-in customer (pure, tested).
 *
 *   POST   /api/customer/push-token  { token, platform }   (bearer)
 *   DELETE /api/customer/push-token  { token }             (bearer, on sign-out, before the session ends)
 *
 * The last token sent is remembered (with the user id), so the app only posts again when the token
 * or the account changes, or once a week so the server's copy stays fresh.
 */
export const PUSH_TOKEN_PATH = '/api/customer/push-token';
export const REREGISTER_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export type PushPlatform = 'ios' | 'android';
export type PushRequest = { path: string; method: 'POST' | 'DELETE'; body: { token: string; platform?: PushPlatform } };
export type Registered = { token: string; userId: string; at: number };

export function registerRequest(token: string, platform: PushPlatform): PushRequest {
  return { path: PUSH_TOKEN_PATH, method: 'POST', body: { token, platform } };
}

export function unregisterRequest(token: string): PushRequest {
  return { path: PUSH_TOKEN_PATH, method: 'DELETE', body: { token } };
}

/** Expo push tokens look like ExponentPushToken[xxxx] (or ExpoPushToken[xxxx]). */
export function isExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && /^Expo(nent)?PushToken\[[^\]\s]{1,200}\]$/.test(token);
}

export function createPushRegistrar(deps: {
  send: (req: PushRequest) => Promise<{ ok: boolean; status: number }>;
  storage: { load(): Promise<Registered | null>; save(r: Registered | null): Promise<void> };
  platform: PushPlatform;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const load = () => deps.storage.load().catch(() => null);
  return {
    /** Sends the token unless this exact token was sent for this user recently. True when the server has it. */
    async register(token: string, userId: string, opts: { force?: boolean } = {}): Promise<boolean> {
      if (!isExpoPushToken(token)) return false;
      const last = await load();
      if (!opts.force && last && last.token === token && last.userId === userId && now() - last.at < REREGISTER_AFTER_MS) return true;
      const res = await deps.send(registerRequest(token, deps.platform));
      if (!res.ok) return false;
      await deps.storage.save({ token, userId, at: now() }).catch(() => undefined);
      return true;
    },
    /** Removes the remembered token from the server (best effort) and forgets it. */
    async unregister(): Promise<void> {
      const last = await load();
      try {
        if (last?.token) await deps.send(unregisterRequest(last.token));
      } catch {
        // Offline: the server drops tokens that stop working
      }
      await deps.storage.save(null).catch(() => undefined);
    },
    lastRegistered: load,
  };
}
