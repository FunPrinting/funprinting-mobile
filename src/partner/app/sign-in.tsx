import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { parseInvitations } from '@/partner/lib/invites';
import { parseNotAPartner } from '@/partner/lib/onboarding';
import { startOnboarding } from '@/partner/lib/onboardingClient';
import { sessionStore, signInTarget } from '@/partner/lib/session';
import type { SignInError } from '@/shared/auth/appSignInCore';
import { SignInPanel } from '@/shared/components/SignInPanel';
import { Banner, Icon, type IconName } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

const POINTS: { icon: IconName; text: string }[] = [
  { icon: { ios: 'bell.badge', android: 'notifications' }, text: 'See new orders and accept or decline them' },
  { icon: { ios: 'printer', android: 'print' }, text: 'Print on a Wi-Fi or AirPrint printer, or control your desktop app' },
  { icon: { ios: 'checkmark.seal', android: 'verified' }, text: 'Mark orders ready for pickup and delivered' },
];

/**
 * Partner sign-in: Google (native picker on Android, browser on iOS) or an email code (src/shared/components/SignInPanel).
 * Accounts without a shop see their team invitations first (invitations.tsx, when the server lists any), then register in the app (register/, when the server sends an onboarding token; older servers:
 * "Register your shop" on <web>/partner). Shops not approved yet see a waiting message.
 * Once signed in, the root layout's Stack.Protected switches to the tabs.
 */
/**
 * not_a_partner with an onboarding token → the invitations screen when the body lists team invitations, otherwise
 * the register screens (the root layout shows them while onboarding is active).
 */
function handleSignInError(error: SignInError): boolean {
  if (error.code !== 'not_a_partner') return false;
  const ticket = parseNotAPartner(error.details);
  if (!ticket) return false;
  sessionStore.set({ message: undefined });
  // The root layout's guards move from sign-in to invitations or register/
  startOnboarding(ticket, parseInvitations(error.details));
  return true;
}

export default function SignIn() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.top}>
            <Image source={require('../../../assets/partner/logo.jpg')} style={styles.logo} accessibilityIgnoresInvertColors />
            <Text style={[type.largeTitle, { color: colors.text }]} accessibilityRole="header">
              FunPrinting Partner
            </Text>
            <Text style={[type.body, { color: colors.textSecondary }]}>Run your print shop from your phone.</Text>
            <View style={{ gap: space.lg, marginTop: space.xl }}>
              {POINTS.map((p) => (
                <View key={p.text} style={styles.point}>
                  <Icon name={p.icon} size={22} color={colors.primary} />
                  <Text style={[type.callout, { color: colors.text, flex: 1 }]}>{p.text}</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={{ gap: space.md }}>
            {session.message ? <Banner tone="info" title={session.message} /> : null}
            <SignInPanel target={signInTarget} onError={handleSignInError} />
            <Text style={[type.footnote, { color: colors.textTertiary, textAlign: 'center' }]}>
              New to FunPrinting? Sign in with Google or your email, then register your shop.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flexGrow: 1, padding: space.xl, gap: space.xxl, justifyContent: 'space-between' },
  top: { gap: space.sm, marginTop: space.xl },
  logo: { width: 64, height: 64, borderRadius: 16, marginBottom: space.md },
  point: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
});
