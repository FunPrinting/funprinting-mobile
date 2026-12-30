import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useNotificationRouting } from '@/customer/lib/notificationRouting';
import { startPushSync } from '@/customer/lib/push';
import { restore, sessionStore } from '@/customer/lib/session';
import { useStore } from '@/shared/store';
import { useTheme } from '@/shared/theme';
import { UpdateBanner } from '@/shared/updates/UpdateBanner';
import { checkOnLaunch } from '@/shared/updates/updater';
import { isPaymentFlow } from '@/customer/lib/paymentFlow';

let restored = false;

/** Opens the screen of a tapped notification; rendered once the Stack exists. */
function NotificationRouter() {
  useNotificationRouting();
  return null;
}

/**
 * One native stack for the whole app; the system back button and gesture pop screens.
 * Links https://funprintingstore.vercel.app/s/<code> and /orders/<id> open s/[code] and
 * orders/[id] directly (App Links / Universal Links, configured in app.json).
 * Tapped push notifications open their order (or the web chat), see src/lib/notificationRouting.ts.
 */
export default function RootLayout() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);

  useEffect(() => {
    if (restored) return;
    restored = true;
    restore().catch(() => sessionStore.set({ status: 'signed-out' }));
  }, []);
  const pathname = usePathname();
  useEffect(() => checkOnLaunch('customer'), []);
  // Push token kept current for the signed-in customer (never asks for permission here)
  useEffect(() => startPushSync(), []);

  if (session.status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerTintColor: colors.primary,
          headerTitleStyle: { color: colors.text },
          headerStyle: { backgroundColor: colors.background },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'FunPrinting', headerLargeTitle: Platform.OS === 'ios' }} />
        <Stack.Screen name="scan" options={{ title: 'Scan shop QR', presentation: 'fullScreenModal', headerShown: false }} />
        <Stack.Screen name="s/[code]" options={{ title: 'Shop' }} />
        <Stack.Screen name="order/documents" options={{ title: 'Your files' }} />
        <Stack.Screen name="order/photos" options={{ title: 'Your photos' }} />
        <Stack.Screen name="order/checkout" options={{ title: 'Pickup and payment' }} />
        <Stack.Screen name="payment/[ref]" options={{ title: 'Payment', gestureEnabled: false }} />
        <Stack.Screen name="orders/index" options={{ title: 'My orders' }} />
        <Stack.Screen name="orders/[id]" options={{ title: 'Order' }} />
        <Stack.Screen name="account" options={{ title: 'Account' }} />
        <Stack.Screen name="sign-in" options={{ title: 'Sign in', presentation: 'modal' }} />
        <Stack.Screen name="callback" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false, animation: 'none' }} />
      </Stack>
      <NotificationRouter />
      {/* Not during checkout or payment: a restart there could lose the order or the payment page */}
      <UpdateBanner app="customer" appName="FunPrinting" blocked={isPaymentFlow(pathname)} />
    </GestureHandlerRootView>
  );
}
