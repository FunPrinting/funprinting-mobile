/**
 * Tapped notifications open their screen (rules in notificationLinks.ts); notifications that arrive
 * while the app is open tell the order screen to reload (orderUpdates).
 */
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { getActiveWebUrl, WEB_HOSTS } from '../../shared/config';
import { notificationOrderId, notificationTarget } from './notificationLinks';
import { createStore } from '../../shared/store';

/** The last order a notification was about; the order screen reloads when it matches. */
export const orderUpdates = createStore<{ orderId?: string; at: number }>({ at: 0 });

const handled = new Set<string>();

function open(response: Notifications.NotificationResponse) {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const id = response.notification.request.identifier;
  if (handled.has(id)) return;
  handled.add(id);
  const data = response.notification.request.content.data;
  const orderId = notificationOrderId(data, WEB_HOSTS);
  if (orderId) orderUpdates.set({ orderId, at: Date.now() });
  const target = notificationTarget(data, { webBase: getActiveWebUrl(), hosts: WEB_HOSTS });
  if (target?.type === 'route') router.navigate(target.href as Href);
  else if (target?.type === 'browser') WebBrowser.openBrowserAsync(target.url).catch(() => undefined);
  Notifications.clearLastNotificationResponse();
}

/** Mount once, inside the root navigator (after the Stack has rendered). */
export function useNotificationRouting() {
  useEffect(() => {
    // The app may have been opened by tapping a notification; wait a tick for the navigator
    const t = setTimeout(() => {
      const last = Notifications.getLastNotificationResponse();
      if (last) open(last);
    }, 0);
    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const received = Notifications.addNotificationReceivedListener((n) => {
      const orderId = notificationOrderId(n.request.content.data, WEB_HOSTS);
      if (orderId) orderUpdates.set({ orderId, at: Date.now() });
    });
    return () => {
      clearTimeout(t);
      tapped.remove();
      received.remove();
    };
  }, []);
}
