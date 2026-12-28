/**
 * partnerApi bound to the signed-in session, plus the shop QR poster
 * (downloaded to the cache and opened in the system print dialog, which can also save or share it).
 */
import { fetch as expoFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import { syncJobs } from './jobs';
import { makePartnerApi, posterPath, type JobToolAction, type PosterSize, type Shop } from './partnerApi';
import { api, apiRaw, deviceId } from './session';
import { readJson, writeJson } from './storage';

export const partnerApi = makePartnerApi(api);

/** Runs a job action and refreshes the jobs list (a re-queued job is then picked up by the station). */
export async function runJobTool(jobId: string, action: JobToolAction) {
  const result = await partnerApi.jobAction(jobId, action);
  syncJobs();
  return result;
}

export async function printShopPoster(shop: Shop, size: PosterSize = 'a4'): Promise<void> {
  const res = await apiRaw(posterPath(shop._id, size), { timeoutMs: 30_000, fetchImpl: expoFetch as unknown as typeof fetch });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.includes('pdf')) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `Could not get the poster (${res.status})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File(Paths.cache, `shop_poster_${(shop.code || shop._id).replace(/[^A-Za-z0-9_-]/g, '_')}_${size}.pdf`);
  if (file.exists) file.delete();
  file.write(bytes);
  await Print.printAsync({ uri: file.uri });
}

type SavedShop = { deviceId: string | null; shopId: string | null };

/** The shop this phone is at, as last saved for this sign-in (the server keeps the real value). */
export function savedDeviceShop(): string | null {
  const saved = readJson<SavedShop>('deviceShop', { deviceId: null, shopId: null });
  return saved.deviceId && saved.deviceId === deviceId() ? saved.shopId : null;
}

export async function setDeviceShop(shopId: string | null) {
  const result = await partnerApi.setDeviceShop(shopId);
  if (result.ok) writeJson('deviceShop', { deviceId: deviceId() ?? null, shopId } satisfies SavedShop);
  return result;
}
