/**
 * Where a tapped push notification goes (pure, tested with node --test).
 *
 * Push data from the server: { url, kind, orderId?, conversationId? }.
 * - Order notifications open the order screen /orders/<id>.
 * - Chat notifications open the website's chat ${WEB}/chat/<conversationId> in the in-app browser,
 *   the same way "Chat with shop" works today (src/lib/chat.ts).
 * - `url` is only followed when it is funprinting://…, an in-app route (/, /orders, /orders/<id>,
 *   /s/<code>, /account), or https://<one of our web hosts>/… . Anything else is ignored, so a
 *   notification can never send the app to some other site.
 */
import { normaliseShopCode, parseLink } from './links.ts';

export type PushData = { url?: string; kind?: string; orderId?: string; conversationId?: string };

export type NotificationTarget = { type: 'route'; href: string } | { type: 'browser'; url: string };

const ORDER_ID = /^[A-Za-z0-9_-]{4,40}$/;
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const APP_SCHEME = 'funprinting';

const str = (v: unknown) => (typeof v === 'string' && v.length <= 2048 ? v : undefined);

/** Reads the notification's data object; unknown keys and non-strings are dropped. */
export function readPushData(data: unknown): PushData {
  if (!data || typeof data !== 'object') return {};
  const d = data as Record<string, unknown>;
  return { url: str(d.url), kind: str(d.kind), orderId: str(d.orderId), conversationId: str(d.conversationId) };
}

export const isChatKind = (kind?: string) => (kind ?? '').toLowerCase().startsWith('chat');
export const isOrderKind = (kind?: string) => (kind ?? '').toLowerCase().startsWith('order');

export function validOrderId(id?: string): string | null {
  return id && ORDER_ID.test(id) ? id : null;
}

/** An in-app route path (no scheme or host) we know how to open, normalised; null otherwise. */
export function inAppRoute(path: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/orders' || clean === '/account') return clean;
  const parts = clean.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  let value: string;
  try {
    value = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  if (parts[0] === 'orders') {
    const id = validOrderId(value);
    return id ? `/orders/${id}` : null;
  }
  if (parts[0] === 's') {
    const code = normaliseShopCode(value);
    return code ? `/s/${code}` : null;
  }
  return null;
}

/** Turns a notification url into a target, or null when it is not one of ours. */
export function targetFromUrl(raw: string, hosts: readonly string[]): NotificationTarget | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('/')) {
    const href = inAppRoute(value);
    return href ? { type: 'route', href } : null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === `${APP_SCHEME}:`) {
    // funprinting://orders/ID (host = "orders") or funprinting:///orders/ID
    const path = url.host ? `/${url.host}${url.pathname === '/' ? '' : url.pathname}` : url.pathname;
    const href = inAppRoute(path || '/');
    return href ? { type: 'route', href } : null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.host.toLowerCase();
  if (!hosts.map((h) => h.toLowerCase()).includes(host)) return null;
  const link = parseLink(url.toString(), hosts);
  if (link?.kind === 'order') return { type: 'route', href: `/orders/${link.id}` };
  if (link?.kind === 'shop') return { type: 'route', href: `/s/${link.code}` };
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'chat') return { type: 'browser', url: url.toString() };
  if (parts.length === 1 && parts[0] === 'orders') return { type: 'route', href: '/orders' };
  return null;
}

/**
 * The screen or page a tapped notification opens. `webBase` is the active web address (chat pages);
 * `hosts` are our web hosts (config.ts WEB_HOSTS).
 */
export function notificationTarget(data: unknown, opts: { webBase: string; hosts: readonly string[] }): NotificationTarget | null {
  const d = readPushData(data);
  if (isChatKind(d.kind)) {
    if (d.conversationId && CONVERSATION_ID.test(d.conversationId)) {
      return { type: 'browser', url: `${opts.webBase.replace(/\/+$/, '')}/chat/${encodeURIComponent(d.conversationId)}` };
    }
    const fromUrl = d.url ? targetFromUrl(d.url, opts.hosts) : null;
    return fromUrl?.type === 'browser' ? fromUrl : null;
  }
  const orderId = validOrderId(d.orderId);
  if (isOrderKind(d.kind) && orderId) return { type: 'route', href: `/orders/${orderId}` };
  if (d.url) {
    const fromUrl = targetFromUrl(d.url, opts.hosts);
    if (fromUrl) return fromUrl;
  }
  return orderId ? { type: 'route', href: `/orders/${orderId}` } : null;
}

/** The order a notification is about (to refresh that order's screen), if any. */
export function notificationOrderId(data: unknown, hosts: readonly string[]): string | null {
  const d = readPushData(data);
  if (isChatKind(d.kind)) return null;
  const id = validOrderId(d.orderId);
  if (id) return id;
  const t = d.url ? targetFromUrl(d.url, hosts) : null;
  const m = t?.type === 'route' ? /^\/orders\/(.+)$/.exec(t.href) : null;
  return m ? m[1] : null;
}
