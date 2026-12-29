/**
 * Push notifications (expo-notifications, SDK 57).
 *
 * - The app never asks on first launch. It offers notifications after the first order is placed
 *   (order screen) and in Account, explaining why ("Get told when your prints are ready"); the
 *   system prompt only appears after the customer taps "Turn on".
 * - Android channels: "orders" (high importance) and "chat". Channels exist before the token is
 *   requested (Android 13 shows its prompt only once a channel exists).
 * - The Expo push token needs the EAS project id (app.json extra.eas.projectId, written by
 *   `npx eas-cli@latest init`). It is sent with the customer's bearer token to
 *   POST /api/customer/push-token and removed with DELETE on sign-out, before the session ends
 *   (src/lib/pushRegistration.ts). A changed token (addPushTokenListener) is sent again.
 * - Remote push needs a development or store build on a real phone; Expo Go on Android has none.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { AppState, Linking, Platform } from 'react-native';
import { isChatKind, readPushData } from './notificationLinks';
import { createPushRegistrar, type Registered } from './pushRegistration';
import { api, onBeforeSignOut, sessionStore } from './session';
import { createStore } from '../../shared/store';

export const CHANNEL_ORDERS = 'orders';
export const CHANNEL_CHAT = 'chat';
export const PUSH_WHY = 'Get told when your prints are ready.';

const KEY_REGISTERED = 'fp.push.registered.v1';
const KEY_PROMPT_DISMISSED = 'fp.push.prompt-dismissed.v1';
const STORE_OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export type PushPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';
export type PushState = {
  permission: PushPermission;
  canAskAgain: boolean;
  /** The server has this phone's token for the signed-in customer. */
  registered: boolean;
  promptDismissed: boolean;
  busy: boolean;
  message?: string;
};

export const pushStore = createStore<PushState>({ permission: 'undetermined', canAskAgain: true, registered: false, promptDismissed: false, busy: false });

// Banners in the foreground too: order updates with sound, chat quietly.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const chat = isChatKind(readPushData(n.request.content.data).kind);
    return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: !chat, shouldSetBadge: false };
  },
});

const registrar = createPushRegistrar({
  send: (req) => api(req.path, { method: req.method, body: req.body, timeoutMs: 10_000 }),
  storage: {
    async load() {
      const raw = await SecureStore.getItemAsync(KEY_REGISTERED, STORE_OPTS);
      return raw ? (JSON.parse(raw) as Registered) : null;
    },
    async save(r) {
      if (r) await SecureStore.setItemAsync(KEY_REGISTERED, JSON.stringify(r), STORE_OPTS);
      else await SecureStore.deleteItemAsync(KEY_REGISTERED, STORE_OPTS);
    },
  },
  platform: Platform.OS === 'ios' ? 'ios' : 'android',
});

onBeforeSignOut(async () => {
  await registrar.unregister();
  pushStore.set({ registered: false });
});

export function easProjectId(): string | undefined {
  const id = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === 'string' && id ? id : undefined;
}

async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  await Promise.all([
    Notifications.setNotificationChannelAsync(CHANNEL_ORDERS, {
      name: 'Order updates',
      description: 'When the shop accepts, prints and has your order ready.',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: '#4F46E5',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    }),
    Notifications.setNotificationChannelAsync(CHANNEL_CHAT, {
      name: 'Chat with shops',
      description: 'New messages from print shops.',
      importance: Notifications.AndroidImportance.DEFAULT,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    }),
  ]);
}

/** Reads the permission and the "not now" choice without asking. */
export async function refreshPushState(): Promise<PushState> {
  const [perm, dismissed, last] = await Promise.all([
    Notifications.getPermissionsAsync().catch(() => null),
    SecureStore.getItemAsync(KEY_PROMPT_DISMISSED, STORE_OPTS).catch(() => null),
    registrar.lastRegistered(),
  ]);
  const user = sessionStore.get().user;
  pushStore.set({
    permission: !Device.isDevice ? 'unavailable' : perm ? (perm.status as PushPermission) : 'unavailable',
    canAskAgain: perm?.canAskAgain ?? false,
    promptDismissed: dismissed === '1',
    registered: Boolean(perm?.granted && last && user && last.userId === user.id),
  });
  return pushStore.get();
}

/** Gets the Expo push token and sends it to the server (when signed in and allowed). */
export async function syncPush(opts: { force?: boolean } = {}): Promise<boolean> {
  const session = sessionStore.get();
  if (session.status !== 'signed-in' || !session.user || !Device.isDevice) return false;
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return false;
  const projectId = easProjectId();
  if (!projectId) {
    pushStore.set({ registered: false, message: 'Notifications need this app build to be linked to EAS (extra.eas.projectId).' });
    return false;
  }
  try {
    await ensureChannels().catch(() => undefined);
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const ok = await registrar.register(token, session.user.id, opts);
    pushStore.set({ registered: ok, message: ok ? undefined : 'Could not turn on notifications. Try again later.' });
    return ok;
  } catch {
    pushStore.set({ registered: false, message: 'Could not turn on notifications. Check your internet connection.' });
    return false;
  }
}

/** "Turn on notifications": asks the system (if it still may), then registers. */
export async function enablePush(): Promise<boolean> {
  pushStore.set({ busy: true, message: undefined });
  try {
    if (!Device.isDevice) {
      pushStore.set({ permission: 'unavailable', message: 'Notifications need a real phone.' });
      return false;
    }
    await ensureChannels().catch(() => undefined);
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) {
      perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    }
    pushStore.set({ permission: perm.status as PushPermission, canAskAgain: perm.canAskAgain });
    if (!perm.granted) {
      if (!perm.canAskAgain) await Linking.openSettings().catch(() => undefined);
      return false;
    }
    return await syncPush({ force: true });
  } catch {
    pushStore.set({ message: 'Could not turn on notifications.' });
    return false;
  } finally {
    pushStore.set({ busy: false });
  }
}

export async function dismissPushPrompt() {
  pushStore.set({ promptDismissed: true });
  await SecureStore.setItemAsync(KEY_PROMPT_DISMISSED, '1', STORE_OPTS).catch(() => undefined);
}

/** Show the after-order offer: not yet decided, may still ask, and not dismissed. */
export function shouldOfferPush(s: PushState): boolean {
  return !s.promptDismissed && s.permission === 'undetermined' && s.canAskAgain;
}

/** Keeps the server's token current: on sign-in, on return to the app, when the token changes. Call once from the root layout. */
export function startPushSync(): () => void {
  const sub = Notifications.addPushTokenListener(() => {
    syncPush({ force: true }).catch(() => undefined);
  });
  let lastStatus = sessionStore.get().status;
  const kick = () => refreshPushState().then((s) => (s.permission === 'granted' ? syncPush() : false)).catch(() => undefined);
  kick();
  // Back from Settings: notifications may have been turned on or off there
  const app = AppState.addEventListener('change', (st) => {
    if (st === 'active' && sessionStore.get().status === 'signed-in') kick();
  });
  const unsub = sessionStore.subscribe(() => {
    const status = sessionStore.get().status;
    if (status === lastStatus) return;
    lastStatus = status;
    if (status === 'signed-in') kick();
    else pushStore.set({ registered: false });
  });
  return () => {
    sub.remove();
    app.remove();
    unsub();
  };
}
