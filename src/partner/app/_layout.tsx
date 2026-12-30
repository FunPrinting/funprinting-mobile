import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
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
  useEffect(() => checkOnLaunch('partner'), []);
  // Tapped notifications open their screen once the signed-in tabs are mounted
  useNotificationTaps(session.status === 'signed-in');

  if (session.status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  const signedIn = session.status === 'signed-in';
  return (
    <>
      <StatusBar style="auto" />
      {/*
        Order matters: a signed-out user is sent to the FIRST screen they may see. sign-in must
        come before callback, or the app opens on the callback screen (a spinner) and stays there.
      */}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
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
