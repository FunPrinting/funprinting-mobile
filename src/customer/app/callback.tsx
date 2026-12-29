import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useTheme } from '@/shared/theme';

/**
 * funprinting://callback?code=…&state=…
 *
 * During sign-in, openAuthSessionAsync() receives this link and hands it to signIn(). On
 * Android the same link also reaches the router and lands here; this screen then steps back
 * to the screen the customer signed in from (or home), so they keep their place.
 */
WebBrowser.maybeCompleteAuthSession();

export default function CallbackScreen() {
  const { colors } = useTheme();
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);
  return <View style={{ flex: 1, backgroundColor: colors.background }} />;
}
