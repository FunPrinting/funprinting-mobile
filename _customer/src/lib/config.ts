/**
 * Server addresses. Defaults to https://funprintingstore.vercel.app, with failover to
 * https://fun-printing.vercel.app and https://www.funprinting.store.
 * Override with EXPO_PUBLIC_WEB_URL (one address) or EXPO_PUBLIC_WEB_URLS (comma-separated).
 *
 * Failover rules (no double submits):
 * - GET (and HEAD): the next address is tried after a connection error, a timeout, a
 *   Cloudflare "origin down" status, or a non-JSON 404/5xx (a parked domain's HTML page).
 * - Anything else (POST, PUT, PATCH, DELETE): the next address is tried only after a
 *   connection error that happened before the server answered (fetch rejected with a
 *   TypeError and our own timeout had not fired). Once any response arrives, or the
 *   request timed out (the server may already be processing it), that result is final.
 */
const trim = (u: string) => u.trim().replace(/\/+$/, '');

const DEFAULT_WEB_URLS = [
  'https://funprintingstore.vercel.app',
  'https://fun-printing.vercel.app',
  'https://www.funprinting.store',
];

const GATEWAY_DOWN_STATUSES = new Set([521, 522, 523, 525, 526, 530]);

function isJsonResponse(res: Response): boolean {
  const ct = res.headers?.get?.('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

function isWrongHostResponse(res: Response): boolean {
  if (GATEWAY_DOWN_STATUSES.has(res.status)) return true;
  // Parked/wrong origin servers (e.g. nginx 404 HTML) don't return JSON API responses
  return !isJsonResponse(res) && (res.status === 404 || res.status >= 500);
}

function buildWebUrls(): string[] {
  const listEnv = (process.env.EXPO_PUBLIC_WEB_URLS || '')
    .split(',')
    .map(trim)
    .filter(Boolean);
  if (listEnv.length) return Array.from(new Set(listEnv));
  if (process.env.EXPO_PUBLIC_WEB_URL) return [trim(process.env.EXPO_PUBLIC_WEB_URL)];
  return [...DEFAULT_WEB_URLS];
}

export const WEB_URLS = buildWebUrls();
export const WEB_URL = WEB_URLS[0];

/** Hosts whose /s/<code> and /orders/<id> links belong to this app. */
export const WEB_HOSTS = Array.from(new Set([...WEB_URLS, ...DEFAULT_WEB_URLS].map((u) => new URL(u).host.toLowerCase())));

let activeWebUrl = WEB_URL;

export function getActiveWebUrl(): string {
  return activeWebUrl;
}

export function setActiveWebUrl(url: string): void {
  const clean = trim(url);
  if (WEB_URLS.includes(clean)) activeWebUrl = clean;
}

function orderedCandidates(): string[] {
  return [activeWebUrl, ...WEB_URLS.filter((u) => u !== activeWebUrl)];
}

const isIdempotent = (method?: string) => {
  const m = (method || 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD';
};

/** A connection that failed before any byte of the request could have been processed. */
function isConnectError(err: unknown, timedOut: boolean): boolean {
  return !timedOut && err instanceof TypeError;
}

export async function fetchWeb(
  path: string,
  init: RequestInit & { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<Response> {
  const { timeoutMs = 20_000, fetchImpl = globalThis.fetch, ...reqInit } = init;
  const retryable = isIdempotent(reqInit.method);
  const candidates = orderedCandidates();
  let lastErr: unknown;
  let lastRes: Response | undefined;
  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i];
    const last = i === candidates.length - 1;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const res = await fetchImpl(`${base}${path}`, { ...reqInit, signal: reqInit.signal || timeout });
      if (retryable && !last && isWrongHostResponse(res)) {
        lastRes = res;
        continue;
      }
      activeWebUrl = base;
      return res;
    } catch (err) {
      if (reqInit.signal?.aborted) throw err;
      lastErr = err;
      if (!retryable && !isConnectError(err, timeout.aborted)) throw err;
    }
  }
  if (lastRes) return lastRes;
  throw lastErr;
}

/** The first address that answers the public pricing API with JSON (used before sign-in). */
export async function resolveReachableWebUrl(timeoutMs = 4_000, fetchImpl: typeof fetch = globalThis.fetch): Promise<string> {
  for (const base of orderedCandidates()) {
    try {
      const res = await fetchImpl(`${base}/api/pricing`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok && isJsonResponse(res)) {
        activeWebUrl = base;
        return base;
      }
    } catch {
      // try next domain
    }
  }
  return activeWebUrl;
}
