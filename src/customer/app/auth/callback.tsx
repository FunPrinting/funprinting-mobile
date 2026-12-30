import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useTheme } from '@/shared/theme';

/**
 * funprinting://auth/callback?code=…&state=… (Google sign-in through the browser, src/shared/auth/appSignIn.ts).
 *
 * openAuthSessionAsync() receives this link and hands it to googleBrowser(), which checks the state. On Android the
 * same link also reaches the router and lands here; this screen only steps back to where the customer was, so a
 * link the app did not start never signs anyone in.
 */
WebBrowser.maybeCompleteAuthSession();

export default function AuthCallbackScreen() {
  const { colors } = useTheme();
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);
  return <View style={{ flex: 1, backgroundColor: colors.background }} />;
}
