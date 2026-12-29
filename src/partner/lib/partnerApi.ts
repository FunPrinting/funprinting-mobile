/**
 * Shop tools on the partner API: job actions (retry, print again, cancel, mark handled),
 * the shop's shops and which shop this phone is at. No React Native imports, so the
 * request shapes are tested with node --test; partnerClient.ts binds it to session.api.
 *
 * Server (FunPrinting-Web):
 * - POST  /api/partner/v1/jobs/{jobId}            { action: 'retry' | 'reprint' | 'cancel' | 'dismiss_attention', reason? }
 * - GET   /api/partner/shops                      { success, shops }
 * - PATCH /api/partner/devices/self               { shopId | null }
 * - GET   /api/partner/shops/{id}/poster?size=a4  PDF
 */
import type { ApiCall } from '../../shared/api.ts';
import type { Job } from './jobLogic.ts';

export type { ApiCall };

export type JobToolAction = { action: 'retry' } | { action: 'reprint'; reason?: string } | { action: 'cancel'; reason: string } | { action: 'dismiss_attention' };

export type Shop = {
  _id: string;
  name: string;
  code?: string;
  /** The server sends an object ({ street, city, state, zipCode }); older servers a string. */
  address?: ShopAddress | string | null;
  isActive?: boolean;
  qrUrl?: string;
  effectiveServices?: unknown;
};

export type PosterSize = 'a4' | 'a5';

export type Request = { path: string; method: 'GET' | 'POST' | 'PATCH'; body?: unknown };

export type JobActionResult =
  | { ok: true; job?: Job; cancelled?: boolean; refundId?: string; refundPending?: boolean }
  | { ok: false; status: number; error: string };

const jobPath = (jobId: string) => `/api/partner/v1/jobs/${encodeURIComponent(jobId)}`;

export function jobActionRequest(jobId: string, a: JobToolAction): Request {
  let body: JobToolAction;
  if (a.action === 'cancel') body = { action: 'cancel', reason: a.reason.trim().slice(0, 200) };
  else if (a.action === 'reprint') body = a.reason?.trim() ? { action: 'reprint', reason: a.reason.trim().slice(0, 200) } : { action: 'reprint' };
  else body = { action: a.action };
  return { path: jobPath(jobId), method: 'POST', body };
}

export function shopsRequest(): Request {
  return { path: '/api/partner/shops', method: 'GET' };
}

export function deviceShopRequest(shopId: string | null): Request {
  return { path: '/api/partner/devices/self', method: 'PATCH', body: { shopId } };
}

export function posterPath(shopId: string, size: PosterSize = 'a4'): string {
  return `/api/partner/shops/${encodeURIComponent(shopId)}/poster?size=${size}`;
}

const NO_CONNECTION = 'Check your internet connection and try again.';

function errorOf(data: unknown, status: number): string {
  const e = (data as { error?: unknown } | null)?.error;
  return typeof e === 'string' && e ? e : `Request failed (${status})`;
}

export function makePartnerApi(call: ApiCall) {
  const send = (r: Request) => call(r.path, { method: r.method, ...(r.body !== undefined ? { body: r.body } : {}) });
  return {
    async jobAction(jobId: string, a: JobToolAction): Promise<JobActionResult> {
      try {
        const res = await send(jobActionRequest(jobId, a));
        if (!res.ok || res.data?.success === false) return { ok: false, status: res.status, error: errorOf(res.data, res.status) };
        const d = res.data ?? {};
        return { ok: true, job: d.job, cancelled: d.cancelled, refundId: d.refundId, refundPending: d.refundPending };
      } catch (err) {
        return { ok: false, status: 0, error: err instanceof Error && err.message !== 'Network request failed' ? err.message : NO_CONNECTION };
      }
    },
    async listShops(): Promise<{ ok: true; shops: Shop[] } | { ok: false; error: string }> {
      try {
        const res = await send(shopsRequest());
        if (!res.ok || res.data?.success === false) return { ok: false, error: errorOf(res.data, res.status) };
        return { ok: true, shops: Array.isArray(res.data?.shops) ? res.data.shops : [] };
      } catch {
        return { ok: false, error: NO_CONNECTION };
      }
    },
    /** The shop the server has for this phone; undefined when the server does not say. */
    async currentDeviceShop(): Promise<string | null | undefined> {
      try {
        const res = await call<{ devices?: { deviceId?: string; shopId?: string | null }[]; currentDeviceId?: string | null }>('/api/partner/devices');
        const me = res.ok ? res.data?.devices?.find((d) => d.deviceId && d.deviceId === res.data.currentDeviceId) : undefined;
        return me && 'shopId' in me ? (me.shopId ?? null) : undefined;
      } catch {
        return undefined;
      }
    },
    async setDeviceShop(shopId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
      try {
        const res = await send(deviceShopRequest(shopId));
        if (!res.ok || res.data?.success === false) return { ok: false, error: errorOf(res.data, res.status) };
        return { ok: true };
      } catch {
        return { ok: false, error: NO_CONNECTION };
      }
    },
  };
}

/** Active shops, for "This phone is at". */
export function activeShops(shops: Shop[]): Shop[] {
  return shops.filter((s) => s.isActive !== false);
}

/** Ask which shop this phone is at when the partner has several and none is chosen. */
export function shouldAskShop(shops: Shop[], shopId: string | null | undefined): boolean {
  const active = activeShops(shops);
  return active.length > 1 && !active.some((s) => s._id === shopId);
}

export type ShopAddress = { street?: string; city?: string; state?: string; zipCode?: string };

/** One line for a shop's address; never an object (React Native crashes rendering an object as text). */
export function shopAddressLine(address: Shop['address']): string {
  if (!address) return '';
  if (typeof address === 'string') return address.trim();
  if (typeof address !== 'object') return '';
  return [address.street, address.city, address.state, address.zipCode]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join(', ');
}
