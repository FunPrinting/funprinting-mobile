import { useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { expiryLabel, invitationTitle } from '@/partner/lib/invites';
import { acceptInvitation, cancelOnboarding, declineInvitation, onboardingStore, registerInstead } from '@/partner/lib/onboardingClient';
import { Banner, Body, Button, Card, Screen, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

/**
 * Sign-in said not_a_partner and listed team invitations for this email (shown by the root layout while
 * onboardingStore.choosing). Accept → that shop's session → the tabs. Decline → the card goes; with none left the
 * register stack shows. "Register my own shop instead" → the register stack.
 */
export default function Invitations() {
  const { colors } = useTheme();
  const { invites, ticket } = useStore(onboardingStore);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string>();

  const run = async (key: string, call: () => Promise<{ kind: string; message?: string }>) => {
    setBusy(key);
    setMessage(undefined);
    const r = await call();
    setBusy(null);
    if ((r.kind === 'error' || r.kind === 'gone') && r.message) setMessage(r.message);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      <Screen>
        <Text style={[type.largeTitle, { color: colors.text }]} accessibilityRole="header">
          Invitations
        </Text>
        <Body>
          {ticket?.email ? `Signed in as ${ticket.email}. ` : ''}
          {invites.length ? 'A print shop invited you to join its team. Accept to manage its orders and messages.' : 'No invitations are left.'}
        </Body>
        {message ? <Banner tone="warning" title={message} /> : null}
        {invites.length ? (
          <Section>
            {invites.map((inv) => {
              const expiry = expiryLabel(inv.expiresAt);
              return (
                <Card key={inv.id}>
                  <View style={{ gap: space.xs }}>
                    <Text style={[type.headline, { color: colors.text }]}>{invitationTitle(inv)}</Text>
                    {expiry ? <Text style={[type.subhead, { color: colors.textSecondary }]}>{expiry}</Text> : null}
                  </View>
                  <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                    <Button
                      title="Accept"
                      onPress={() => run(`accept:${inv.id}`, () => acceptInvitation(inv.id))}
                      loading={busy === `accept:${inv.id}`}
                      disabled={busy !== null}
                      accessibilityLabel={`Accept the invitation to ${inv.shopName}`}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Decline"
                      variant="secondary"
                      onPress={() => run(`decline:${inv.id}`, () => declineInvitation(inv.id))}
                      loading={busy === `decline:${inv.id}`}
                      disabled={busy !== null}
                      accessibilityLabel={`Decline the invitation to ${inv.shopName}`}
                      style={{ flex: 1 }}
                    />
                  </View>
                </Card>
              );
            })}
          </Section>
        ) : null}
        <Button title="Register my own shop instead" variant={invites.length ? 'plain' : 'primary'} onPress={registerInstead} disabled={busy !== null} />
        <Button title="Cancel" variant="plain" onPress={() => cancelOnboarding()} disabled={busy !== null} />
      </Screen>
    </SafeAreaView>
  );
}
