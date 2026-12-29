/**
 * "Chat with shop": the website's /chat ordering page in an in-app browser, until the app
 * has its own chat screen.
 */
import * as WebBrowser from 'expo-web-browser';
import { getActiveWebUrl } from '../../shared/config';

export function chatUrl(shopCode?: string, orderId?: string): string {
  const q = new URLSearchParams();
  if (shopCode) q.set('shop', shopCode);
  if (orderId) q.set('order', orderId);
  const qs = q.toString();
  return `${getActiveWebUrl()}/chat${qs ? `?${qs}` : ''}`;
}

export function openChat(shopCode?: string, orderId?: string) {
  return WebBrowser.openBrowserAsync(chatUrl(shopCode, orderId)).catch(() => undefined);
}
