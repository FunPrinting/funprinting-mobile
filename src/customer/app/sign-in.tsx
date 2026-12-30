import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { sessionStore, signIn, signInTarget } from '@/customer/lib/session';
import { SignInPanel } from '@/shared/components/SignInPanel';
import { Banner, Body, Screen } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

/**
 * Sign-in screen (opened by "Sign in" on screens that need an account). Google or an email code; the website
 * sign-in as a last fallback. Closes itself once signed in, when it is the visible screen again (on Android the
 * browser's auth/callback link may briefly sit on top of it).
 */
export default function SignInScreen() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const signedIn = session.status === 'signed-in';

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      if (router.canGoBack()) router.back();
      else router.replace('/');
    }, [signedIn]),
  );

  return (
    <Screen>
      <View style={styles.top}>
        <Image source={require('../../../assets/customer/logo.jpg')} style={styles.logo} accessibilityIgnoresInvertColors accessibilityLabel="FunPrinting logo" />
        <Text style={[type.title, { color: colors.text }]} accessibilityRole="header">
          Sign in to FunPrinting
        </Text>
        <Body>Upload files, pay and follow your orders. New here? Signing in creates your account.</Body>
      </View>
      {session.message && session.status === 'signed-out' ? <Banner tone="info" title={session.message} /> : null}
      <SignInPanel target={signInTarget} websiteSignIn={signIn} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { gap: space.sm, alignItems: 'flex-start' },
  logo: { width: 64, height: 64, borderRadius: 16, marginBottom: space.sm },
});
