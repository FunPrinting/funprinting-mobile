/**
 * One update flow for both apps. Asks FunPrinting-Web /api/app/latest with this APK's runtime version (native
 * fingerprint) and version, then:
 *   apk  -> offers the new APK (download + system installer)
 *   ota  -> expo-updates downloads the JavaScript update; the banner offers "Restart" (never automatic)
 *   none -> up to date
 * expo-updates also checks on its own at launch (checkAutomatically ON_LOAD); a download from that check shows the
 * same banner (Updates.useUpdates().isUpdatePending).
 */
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import { fetchWeb } from '../config';
import { createStore } from '../store';
import { downloadAndInstallApk } from './apk';
import { APK_NAME, decide, latestPath, type AppName, type LatestApk } from './decision';

export type UpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'apk-available' | 'downloading' | 'ota-ready' | 'error';
export type UpdateState = { status: UpdateStatus; message?: string; apk?: LatestApk };

export const updateStore = createStore<UpdateState>({ status: 'idle' });

/** The installed APK's version (2.0.<run>). Not Constants.expoConfig: inside an OTA update that is the update's config. */
export const nativeVersion = () => Application.nativeApplicationVersion ?? '';
export const runningUpdateId = () => (Updates.isEnabled ? Updates.updateId : null);
export const isEmbedded = () => !Updates.isEnabled || Updates.isEmbeddedLaunch;

let inFlight: Promise<UpdateState> | null = null;

export function checkForAppUpdate(app: AppName): Promise<UpdateState> {
  if (Platform.OS !== 'android') return Promise.resolve(set({ status: 'up-to-date', message: 'Updates come from the App Store.' }));
  if (inFlight) return inFlight;
  inFlight = run(app).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

function set(s: UpdateState): UpdateState {
  updateStore.set({ message: undefined, apk: undefined, ...s });
  return updateStore.get();
}

async function run(app: AppName): Promise<UpdateState> {
  // An update already downloaded stays ready; checking again would only repeat the download.
  if (updateStore.get().status === 'ota-ready') return updateStore.get();
  set({ status: 'checking' });
  let answer: unknown;
  try {
    const res = await fetchWeb(latestPath(app, Updates.runtimeVersion, nativeVersion()), { timeoutMs: 15_000 });
    if (!res.ok) return set({ status: 'error', message: `The update server answered ${res.status}.` });
    answer = await res.json();
  } catch (err) {
    return set({ status: 'error', message: err instanceof Error ? err.message : 'No connection to the update server.' });
  }
  const d = decide(answer, runningUpdateId());
  if (d.kind === 'error') return set({ status: 'error', message: d.message });
  if (d.kind === 'apk') return set({ status: 'apk-available', apk: d.apk });
  if (d.kind === 'none') return set({ status: 'up-to-date' });
  if (!Updates.isEnabled) return set({ status: 'up-to-date', message: 'Over-the-air updates are off in this build.' });
  try {
    set({ status: 'downloading' });
    const r = await Updates.fetchUpdateAsync();
    return r.isNew || r.isRollBackToEmbedded ? set({ status: 'ota-ready' }) : set({ status: 'up-to-date' });
  } catch (err) {
    return set({ status: 'error', message: err instanceof Error ? err.message : 'The update could not be downloaded.' });
  }
}

export async function installApk(app: AppName): Promise<void> {
  const apk = updateStore.get().apk;
  if (!apk) return;
  set({ status: 'downloading', apk });
  try {
    await downloadAndInstallApk(apk.url, APK_NAME[app]);
    set({ status: 'apk-available', apk });
  } catch (err) {
    set({ status: 'apk-available', apk, message: `Download failed: ${err instanceof Error ? err.message : 'unknown error'}` });
  }
}

/** Runs the downloaded JavaScript update now. Callers make sure nothing important is running (printing, payment). */
export function restartToUpdate(): void {
  Updates.reloadAsync().catch((err) => set({ status: 'error', message: err instanceof Error ? err.message : 'Restart failed.' }));
}

let launchChecked = false;
/** Once per app start, in the background. */
export function checkOnLaunch(app: AppName): void {
  if (launchChecked || __DEV__) return;
  launchChecked = true;
  checkForAppUpdate(app).catch(() => undefined);
}
