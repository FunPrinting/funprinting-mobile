import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Image, StyleSheet, Text, View } from 'react-native';
import { PushSettingsRow } from '@/customer/components/PushPrompt';
import { Banner, Body, Button, Card, Row, Screen, Section } from '@/shared/components/ui';
import { getActiveWebUrl } from '@/shared/config';
import { deleteAccount, refreshMe, sessionStore, signIn, signInTarget, signOut } from '@/customer/lib/session';
import { DeleteAccountRow, DeletionHelpRow } from '@/shared/components/DangerZone';
import { SignInPanel } from '@/shared/components/SignInPanel';
import { useStore } from '@/shared/store';
import { AppUpdateSection } from '@/shared/updates/AppUpdateSection';
import { space, type, useTheme } from '@/shared/theme';

const DELETE_EXPLANATION = [
  'Deletes your sign-in, name, email and phone, your saved drafts and your chats with shops. You are signed out on every device.',
  'Past orders are kept, anonymised, for the shops’ tax records.',
  'You can’t delete your account while an order is in progress.',
];
export default function Account() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session.status === 'signed-in') refreshMe().catch(() => undefined);
  }, [session.status]);

  const onSignOut = () => {
    Alert.alert('Sign out?', 'Your orders stay in your account. Sign in again to see them.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          await signOut();
          setBusy(false);
        },
      },
    ]);
  };

  return (
    <Screen>
      <View style={styles.top}>
        <Image source={require('../../../assets/customer/logo.jpg')} style={styles.logo} accessibilityIgnoresInvertColors accessibilityLabel="FunPrinting logo" />
        <Text style={[type.title, { color: colors.text }]} accessibilityRole="header">
          {session.status === 'signed-in' ? (session.user?.name || 'Your account') : 'Sign in to FunPrinting'}
        </Text>
        {session.status === 'signed-in' ? <Body>{session.user?.email}</Body> : <Body>Upload files, pay and follow your orders. New here? Signing in creates your account.</Body>}
      </View>

      {session.message && session.status === 'signed-out' ? <Banner tone="info" title={session.message} /> : null}

      {session.status === 'signed-in' ? (
        <>
          <Section>
            <Card style={{ paddingVertical: space.xs }}>
              <Row first title="My orders" icon={{ ios: 'list.bullet.rectangle', android: 'receipt_long' }} onPress={() => router.push('/orders')} />
            </Card>
          </Section>
          <Section title="Notifications">
            <PushSettingsRow />
          </Section>
          <Button title="Sign out" variant="destructive" loading={busy} onPress={onSignOut} />
          <Section title="Delete" footer="Deleting can’t be undone.">
            <Card>
              <DeleteAccountRow first explanation={DELETE_EXPLANATION} onDelete={deleteAccount} />
              <DeletionHelpRow webBase={getActiveWebUrl()} />
            </Card>
          </Section>
        </>
      ) : (
        <SignInPanel target={signInTarget} websiteSignIn={signIn} />
      )}

      <AppUpdateSection app="customer" blocked={false} blockedReason="" />
      <Body tone="tertiary">Connected to {getActiveWebUrl().replace(/^https:\/\//, '')}</Body>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { gap: space.sm, alignItems: 'flex-start' },
  logo: { width: 64, height: 64, borderRadius: 16, marginBottom: space.sm },
});
