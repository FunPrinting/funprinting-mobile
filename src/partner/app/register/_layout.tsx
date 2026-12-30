import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { useTheme } from '@/shared/theme';

/**
 * Register a shop in the app (shown by the root layout while onboardingStore.active):
 *   index     shop name, owner, phone
 *   location  map pin / current location, address → POST /api/partner/register (signs the partner in)
 *   payout    UPI or bank, or skip (needs the new session)
 *   done      "submitted for approval" → the tabs
 * After register succeeds there is no way back to the first two steps.
 */
export default function RegisterLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text },
        headerStyle: { backgroundColor: colors.background },
        contentStyle: { backgroundColor: colors.background },
        headerBackButtonDisplayMode: Platform.OS === 'ios' ? 'minimal' : undefined,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Register your shop' }} />
      <Stack.Screen name="location" options={{ title: 'Shop address' }} />
      <Stack.Screen name="payout" options={{ title: 'Payouts', headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="done" options={{ title: 'All set', headerBackVisible: false, gestureEnabled: false }} />
    </Stack>
  );
}
