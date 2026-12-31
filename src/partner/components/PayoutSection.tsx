import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { PayoutStatus } from '@/partner/components/PayoutForm';
import { loadPayout, payoutStore } from '@/partner/lib/onboardingClient';
import { canManage, OWNER_ONLY_PAYOUT } from '@/partner/lib/team';
import { profileStore } from '@/partner/lib/teamClient';
import { Body, Button, Card, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';

/**
 * Settings → Payouts: the masked UPI ID or bank account with its status, and "Change" / "Add".
 * Team members see it read-only (the server answers owner_only to their changes).
 */
export function PayoutSection() {
  const { loaded, payout, error } = useStore(payoutStore);
  const owner = canManage(useStore(profileStore).role);
  useFocusEffect(
    useCallback(() => {
      void loadPayout();
    }, [])
  );
  // An older server without payouts answers with an error before anything loaded: show nothing
  if (!loaded && error) return null;
  return (
    <Section title="Payouts" footer="Where FunPrinting sends your earnings from online orders. Cash (COD) orders don’t need this.">
      <Card>
        {!loaded ? (
          <Body tone="tertiary">Loading…</Body>
        ) : payout ? (
          <PayoutStatus payout={payout} />
        ) : (
          <Body>{owner ? 'No UPI ID or bank account yet. Add one to accept online payments.' : 'No UPI ID or bank account yet.'}</Body>
        )}
        {loaded && !owner ? <Body tone="tertiary">{OWNER_ONLY_PAYOUT}.</Body> : null}
        {loaded && owner ? (
          <Button
            variant="secondary"
            title={payout ? 'Change' : 'Add UPI or bank'}
            onPress={() => router.push('/settings/payout')}
            style={{ alignSelf: 'flex-start' }}
          />
        ) : null}
      </Card>
    </Section>
  );
}
