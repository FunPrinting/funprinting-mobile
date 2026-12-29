/**
 * Push notifications for when the app is not running as a print station. The funprinting-wss socket
 * still drives the station while the app is open; push reaches the partner when it is closed.
 *
 * - Permission is asked only when the partner taps "Turn on" (Jobs tab card or Settings), never at launch.
 * - The Expo push token needs the EAS projectId (app.json expo.extra.eas.projectId, set by `eas init`).
 *   Without it the app says push is not set up in this build.
 * - The token is registered after sign-in, again when it changes, and removed on sign-out (before the
 *   session tokens are cleared, see session.onBeforeSignOut).
 * - Taps open the screen in `data` (notificationLinks.ts). A chat push for the conversation already on
 *   screen is not shown as a banner.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';
import { WEB_URLS } from './config';
import { hostsOf, notificationTarget, parseNotificationData, shouldPresentInForeground } from './notificationLinks';
import { CHANNELS, makePushApi, normalizePushPrefs, type PushPrefs } from './pushApi';
import { api } from './session';
import { readJson, writeJson } from './storage';
import { createStore } from '../../shared/store';

type Saved = { enabled: boolean; prefs: PushPrefs; token?: string; promptDismissed?: boolean };
const FILE = 'push';
const saved = readJson<Saved>(FILE, { enabled: false, prefs: normalizePushPrefs(undefined) });

export type PushState = {
  /** The partner turned push on (asked for permission from the app). */
  enabled: boolean;
  permission: 'unknown' | 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  prefs: PushPrefs;
  token?: string;
  registered: boolean;
  promptDismissed: boolean;
  busy: boolean;
  message?: string;
};

export const pushStore = createStore<PushState>({
  enabled: saved.enabled,
  permission: 'unknown',
  canAskAgain: true,
  prefs: normalizePushPrefs(saved.prefs),
  token: saved.token,
  registered: false,
  promptDismissed: Boolean(saved.promptDismissed),
  busy: false,
});

function persist() {
  const s = pushStore.get();
  writeJson(FILE, { enabled: s.enabled, prefs: s.prefs, token: s.token, promptDismissed: s.promptDismissed } satisfies Saved);
}

const pushApi = makePushApi(api);
const platform = Platform.OS === 'ios' ? 'ios' : 'android';
const extraHosts = hostsOf(WEB_URLS);

export function projectId(): string | undefined {
  const id = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === 'string' && id ? id : undefined;
}

/** Why push can't work in this build, or null when it can. */
export function pushUnavailableReason(): string | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return 'Notifications work on phones only.';
  if (!Device.isDevice) return 'Notifications need a real phone, not a simulator.';
  if (!projectId()) return 'Notifications are not set up in this app build yet.';
  return null;
}

// ── Foreground behaviour ────────────────────────────────────────────────

let openConversationId: string | null = null;

/** The Messages screen reports the conversation it shows (null when none or not focused). */
export function setOpenConversation(id: string | null) {
  openConversationId = id;
}

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const data = n.request.content.data;
    const show = shouldPresentInForeground(data, openConversationId);
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  },
});

// ── Channels and permission ─────────────────────────────────────────────

async function setupChannels() {
  if (Platform.OS !== 'android') return;
  await Promise.all([
    Notifications.setNotificationChannelAsync(CHANNELS.orders.id, {
      name: CHANNELS.orders.name,
      description: CHANNELS.orders.description,
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: '#4F46E5',
    }),
    Notifications.setNotificationChannelAsync(CHANNELS.chat.id, {
      name: CHANNELS.chat.name,
      description: CHANNELS.chat.description,
      importance: Notifications.AndroidImportance.DEFAULT,
    }),
  ]);
}

export async function refreshPermission() {
  try {
    const p = await Notifications.getPermissionsAsync();
    const iosOk =
      p.ios?.status === Notifications.IosAuthorizationStatus.AUTHORIZED ||
      p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
      p.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL;
    const granted = p.granted || iosOk;
    pushStore.set({ permission: granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined', canAskAgain: p.canAskAgain });
    return granted;
  } catch {
    pushStore.set({ permission: 'unknown' });
    return false;
  }
}

// ── Token registration ──────────────────────────────────────────────────

async function currentExpoToken(): Promise<string> {
  const id = projectId();
  if (!id) throw new Error('missing projectId');
  return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
}

async function register(token: string): Promise<boolean> {
  const r = await pushApi.register(token, platform, pushStore.get().prefs);
  pushStore.set({ token, registered: r.ok, message: r.ok ? undefined : `Could not turn on notifications: ${r.error}` });
  persist();
  return r.ok;
}

/** "Turn on" in the app: explains first (caller), then asks Android/iOS, then registers. */
export async function enablePush(): Promise<{ ok: boolean; message?: string }> {
  const reason = pushUnavailableReason();
  if (reason) {
    pushStore.set({ message: reason });
    return { ok: false, message: reason };
  }
  pushStore.set({ busy: true, message: undefined });
  try {
    // Android 13+: the system prompt only appears once a channel exists
    await setupChannels().catch(() => undefined);
    let granted = await refreshPermission();
    if (!granted && pushStore.get().canAskAgain) {
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
      granted = await refreshPermission();
    }
    if (!granted) {
      const message = 'Notifications are off for this app. Turn them on in your phone settings.';
      pushStore.set({ message });
      return { ok: false, message };
    }
    pushStore.set({ enabled: true, promptDismissed: true });
    persist();
    let token: string;
    try {
      token = await currentExpoToken();
    } catch (err) {
      // Android: no Firebase config (google-services.json) in this build; iOS: no APNs entitlement
      console.warn('Expo push token unavailable:', err);
      const message = 'This app build cannot receive notifications yet. Please update the app.';
      pushStore.set({ message });
      return { ok: false, message };
    }
    const ok = await register(token);
    return ok ? { ok } : { ok, message: pushStore.get().message };
  } catch {
    const message = 'Could not turn on notifications. Check your internet connection and try again.';
    pushStore.set({ message });
    return { ok: false, message };
  } finally {
    pushStore.set({ busy: false });
  }
}

/** After sign-in and on every start: keeps the server's copy of the token and prefs current. Never asks. */
export async function syncPushRegistration() {
  if (!pushStore.get().enabled || pushUnavailableReason()) return;
  await setupChannels().catch(() => undefined);
  if (!(await refreshPermission())) {
    pushStore.set({ registered: false });
    return;
  }
  try {
    await register(await currentExpoToken());
  } catch {
    // offline: tried again on the next start or token change
  }
}

export async function setPushPrefs(patch: Partial<PushPrefs>) {
  const before = pushStore.get().prefs;
  pushStore.set({ prefs: { ...before, ...patch } });
  persist();
  const token = pushStore.get().token;
  if (!token || !pushStore.get().enabled) return;
  const ok = await register(token);
  if (!ok) {
    pushStore.set({ prefs: before });
    persist();
  }
}

/** Sign-out: removes this phone's token while the session can still call the API. */
export async function unregisterPush() {
  const token = pushStore.get().token;
  if (token) await pushApi.unregister(token).catch(() => undefined);
  pushStore.set({ token: undefined, registered: false });
  persist();
}

export function dismissPushPrompt() {
  pushStore.set({ promptDismissed: true });
  persist();
}

export function openNotificationSettings() {
  Linking.openSettings().catch(() => undefined);
}

/** Re-registers when Android/iOS rolls the push token. Returns the unsubscribe function. */
export function watchPushToken(): () => void {
  const sub = Notifications.addPushTokenListener(() => {
    if (!pushStore.get().enabled) return;
    currentExpoToken()
      .then((t) => register(t))
      .catch(() => undefined);
  });
  return () => sub.remove();
}

// ── Taps ────────────────────────────────────────────────────────────────

function openFromNotification(n: Notifications.Notification) {
  const data = parseNotificationData(n.request.content.data);
  const target = notificationTarget(data, extraHosts);
  if (target.params) router.push({ pathname: target.pathname, params: target.params });
  else router.push(target.pathname);
}

/** Root layout: opens the screen a tapped notification is about (also when it launched the app). */
export function useNotificationTaps(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    const handled = new Set<string>();
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const id = r.notification.request.identifier;
      if (handled.has(id)) return;
      handled.add(id);
      openFromNotification(r.notification);
      Notifications.clearLastNotificationResponse();
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [signedIn]);
}
