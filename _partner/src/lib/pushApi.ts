/**
 * Push token registration on the partner API. Pure (no React Native imports), so the request
 * shapes are tested with node --test; push.ts binds it to session.api and expo-notifications.
 *
 * Server (FunPrinting-Web):
 * - POST   /api/partner/push-token  { token, platform: 'ios' | 'android', pushPrefs?: { newOrders, chat } }
 * - DELETE /api/partner/push-token  { token }   (sent on sign-out, before the session tokens are cleared)
 */
import type { ApiCall, Request as BaseRequest } from './partnerApi.ts';

export type PushPrefs = { newOrders: boolean; chat: boolean };
export type PushPlatform = 'ios' | 'android';
export type PushRequest = Omit<BaseRequest, 'method'> & { method: 'POST' | 'DELETE' };

export const DEFAULT_PUSH_PREFS: PushPrefs = { newOrders: true, chat: true };
export const PUSH_TOKEN_PATH = '/api/partner/push-token';

/** Android channels; the server sets `channelId` to one of these. */
export const CHANNELS = {
  orders: { id: 'orders', name: 'New orders', description: 'A customer placed an order at your shop.' },
  chat: { id: 'chat', name: 'Customer messages', description: 'A customer sent you a message.' },
} as const;

/** Expo push tokens look like ExponentPushToken[xxxx] (older: ExpoPushToken[xxxx]). */
export function isExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(token);
}

/** Saved prefs from an older or damaged file become the defaults, field by field. */
export function normalizePushPrefs(raw: unknown): PushPrefs {
  const p = raw && typeof raw === 'object' ? (raw as Partial<PushPrefs>) : {};
  return {
    newOrders: typeof p.newOrders === 'boolean' ? p.newOrders : DEFAULT_PUSH_PREFS.newOrders,
    chat: typeof p.chat === 'boolean' ? p.chat : DEFAULT_PUSH_PREFS.chat,
  };
}

export function registerPushTokenRequest(token: string, platform: PushPlatform, prefs?: Partial<PushPrefs>): PushRequest {
  const body: { token: string; platform: PushPlatform; pushPrefs?: PushPrefs } = { token, platform };
  if (prefs) body.pushPrefs = normalizePushPrefs(prefs);
  return { path: PUSH_TOKEN_PATH, method: 'POST', body };
}

export function unregisterPushTokenRequest(token: string): PushRequest {
  return { path: PUSH_TOKEN_PATH, method: 'DELETE', body: { token } };
}

export function makePushApi(call: ApiCall) {
  const send = async (r: PushRequest): Promise<{ ok: true } | { ok: false; status: number; error: string }> => {
    try {
      const res = await call(r.path, { method: r.method, body: r.body, timeoutMs: 10_000 });
      if (!res.ok || res.data?.success === false) {
        const e = res.data?.error;
        return { ok: false, status: res.status, error: typeof e === 'string' && e ? e : `Request failed (${res.status})` };
      }
      return { ok: true };
    } catch {
      return { ok: false, status: 0, error: 'Check your internet connection and try again.' };
    }
  };
  return {
    register: (token: string, platform: PushPlatform, prefs?: Partial<PushPrefs>) => send(registerPushTokenRequest(token, platform, prefs)),
    unregister: (token: string) => send(unregisterPushTokenRequest(token)),
  };
}
