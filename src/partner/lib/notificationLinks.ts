/**
 * Where a tapped push notification goes, and whether a foreground one is shown. Pure (no React
 * Native imports), so it is tested with node --test; push.ts binds it to expo-notifications.
 *
 * The server sends `data` = { url, kind, orderId?, conversationId? }. `url` is trusted only when it
 * is an in-app path, a funprintingpartner:// link or an https link to one of our web hosts; anything
 * else is ignored and `kind` decides. Web paths (/partner/orders, /partner/chat) map to the tabs.
 */

export type NotificationData = { url?: string; kind?: string; orderId?: string; conversationId?: string };

export type NotificationTarget =
  | { pathname: '/'; params?: undefined }
  | { pathname: '/orders'; params?: { orderId: string } }
  | { pathname: '/messages'; params?: { conversationId: string } };

/** Our web hosts (https only). WEB_URLS from config.ts are added by the caller. */
export const WEB_HOSTS = ['funprinting.store', 'www.funprinting.store', 'funprintingstore.vercel.app', 'fun-printing.vercel.app'];

const APP_SCHEME = 'funprintingpartner:';
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const str = (v: unknown, max = 2048) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);
const id = (v: unknown) => {
  const s = str(v, 64);
  return s && ID.test(s) ? s : undefined;
};

/** Keeps only well-formed fields from a notification's `data`. */
export function parseNotificationData(raw: unknown): NotificationData {
  if (!raw || typeof raw !== 'object') return {};
  const d = raw as Record<string, unknown>;
  const out: NotificationData = {};
  const url = str(d.url);
  const kind = str(d.kind, 64);
  const orderId = id(d.orderId);
  const conversationId = id(d.conversationId);
  if (url) out.url = url;
  if (kind) out.kind = kind;
  if (orderId) out.orderId = orderId;
  if (conversationId) out.conversationId = conversationId;
  return out;
}

/** The path (with query) of a link we may open, or null for anything outside the app and our sites. */
export function safeNotificationPath(url: string | undefined, extraHosts: readonly string[] = []): string | null {
  if (!url) return null;
  const raw = url.trim();
  // Relative in-app path. "//host" is protocol-relative and "/\" is treated as a host by some parsers.
  if (raw.startsWith('/')) {
    if (raw.startsWith('//') || raw.startsWith('/\\')) return null;
    return /[\s\\]/.test(raw) ? null : raw;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol === APP_SCHEME) {
    // funprintingpartner://orders?x → host "orders"; funprintingpartner:///orders → path "/orders"
    const path = `/${[u.host, u.pathname.replace(/^\/+/, '')].filter(Boolean).join('/')}`;
    return `${path}${u.search}`;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const hosts = new Set([...WEB_HOSTS, ...extraHosts.map((h) => h.toLowerCase())]);
  if (!hosts.has(u.hostname.toLowerCase())) return null;
  return `${u.pathname || '/'}${u.search}`;
}

/** Host names of full URLs such as WEB_URLS. */
export function hostsOf(urls: readonly string[]): string[] {
  const out: string[] = [];
  for (const u of urls) {
    try {
      out.push(new URL(u).hostname.toLowerCase());
    } catch {
      // not a URL
    }
  }
  return out;
}

const isChatKind = (kind?: string) => !!kind && /^(chat|message)/i.test(kind);
const isOrderKind = (kind?: string) => !!kind && /order/i.test(kind);

function screenOf(pathname: string): 'orders' | 'messages' | 'home' | null {
  const p = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (p === '/' || p === '/partner' || p === '/partner/dashboard' || p === '/jobs') return 'home';
  if (/^(\/partner)?\/orders(\/|$)/.test(p)) return 'orders';
  if (/^(\/partner)?\/(messages|chat)(\/|$)/.test(p)) return 'messages';
  return null;
}

function lastSegment(pathname: string): string | undefined {
  const parts = pathname.split('/').filter(Boolean);
  return parts.length > 2 || (parts.length === 2 && parts[0] !== 'partner') ? id(decodeURIComponentSafe(parts[parts.length - 1])) : undefined;
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The screen a tapped notification opens. Unknown or unsafe links open the Jobs tab. */
export function notificationTarget(rawData: unknown, extraHosts: readonly string[] = []): NotificationTarget {
  const data = parseNotificationData(rawData);
  const path = safeNotificationPath(data.url, extraHosts);
  let screen: 'orders' | 'messages' | 'home' | null = null;
  let query = new URLSearchParams();
  let fromPath: string | undefined;
  if (path) {
    const [pathname, search = ''] = path.split('?');
    screen = screenOf(pathname.split('#')[0]);
    query = new URLSearchParams(search.split('#')[0]);
    if (screen && screen !== 'home') fromPath = lastSegment(pathname.split('#')[0]);
  }
  if (!screen || screen === 'home') {
    if (isChatKind(data.kind) || (!data.kind && data.conversationId)) screen = 'messages';
    else if (isOrderKind(data.kind) || (!data.kind && data.orderId)) screen = 'orders';
    else screen = 'home';
  }
  if (screen === 'messages') {
    const conversationId = data.conversationId ?? id(query.get('conversationId')) ?? id(query.get('conversation')) ?? fromPath;
    return conversationId ? { pathname: '/messages', params: { conversationId } } : { pathname: '/messages' };
  }
  if (screen === 'orders') {
    const orderId = data.orderId ?? id(query.get('orderId')) ?? id(query.get('order')) ?? fromPath;
    return orderId ? { pathname: '/orders', params: { orderId } } : { pathname: '/orders' };
  }
  return { pathname: '/' };
}

/** Foreground: a chat push for the conversation already open on screen is not shown as a banner. */
export function shouldPresentInForeground(rawData: unknown, openConversationId: string | null | undefined): boolean {
  if (!openConversationId) return true;
  const data = parseNotificationData(rawData);
  if (!isChatKind(data.kind) && !data.conversationId) return true;
  const target = notificationTarget(data);
  return !(target.pathname === '/messages' && target.params?.conversationId === openConversationId);
}
