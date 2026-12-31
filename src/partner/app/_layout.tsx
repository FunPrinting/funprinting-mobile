import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { onboardingStore } from '@/partner/lib/onboardingClient';
import { stationStore } from '@/partner/lib/printStation';
import { useNotificationTaps } from '@/partner/lib/push';
import { useAppServices } from '@/partner/lib/services';
import { useStore } from '@/shared/store';
import { useTheme } from '@/shared/theme';
import { UpdateBanner } from '@/shared/updates/UpdateBanner';
import { checkOnLaunch } from '@/shared/updates/updater';

export default function RootLayout() {
  const session = useAppServices();
  const { colors } = useTheme();
  const station = useStore(stationStore);
  const onboarding = useStore(onboardingStore);
  useEffect(() => checkOnLaunch('partner'), []);
  // Tapped notifications open their screen once the signed-in tabs are mounted
  useNotificationTaps(session.status === 'signed-in');

  if (session.status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  const signedIn = session.status === 'signed-in';
  // Registering a shop: the register stack stays up after register() signs in, until the done screen.
  // With team invitations the invitations screen comes first (choosing); accepting one ends onboarding.
  const registering = onboarding.active;
  const choosing = registering && onboarding.choosing;
  return (
    <>
      <StatusBar style="auto" />
      {/*
        Order matters: a signed-out user is sent to the FIRST screen they may see. sign-in must
        come before callback, or the app opens on the callback screen (a spinner) and stays there.
      */}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={signedIn && !registering}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn && !registering}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Protected guard={choosing}>
          <Stack.Screen name="invitations" />
        </Stack.Protected>
        <Stack.Protected guard={registering && !choosing}>
          <Stack.Screen name="register" />
        </Stack.Protected>
        {/* Sign-in callbacks (funprintingpartner://callback and ://auth/callback): reachable either way, then move on */}
        <Stack.Screen name="callback" options={{ animation: 'none' }} />
        <Stack.Screen name="auth/callback" options={{ animation: 'none' }} />
      </Stack>
      {/* Never restarts or installs while this phone is printing a job */}
      <UpdateBanner app="partner" appName="FunPrinting Partner" blocked={Boolean(station.current)} />
    </>
  );
}
