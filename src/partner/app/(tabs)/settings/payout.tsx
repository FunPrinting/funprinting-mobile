import { router, Stack } from 'expo-router';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { PayoutForm, PayoutStatus } from '@/partner/components/PayoutForm';
import { payoutStore } from '@/partner/lib/onboardingClient';
import { Card, Screen, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';

/** Settings → Payouts → Change: the same form as registration step 3. */
export default function ChangePayout() {
  const { payout } = useStore(payoutStore);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: payout ? 'Change payouts' : 'Add payouts', headerLargeTitle: false }} />
      <Screen>
        {payout ? (
          <Section title="Now">
            <Card>
              <PayoutStatus payout={payout} />
            </Card>
          </Section>
        ) : null}
        <PayoutForm initialName={payout?.beneficiaryName} onSaved={() => router.back()} />
      </Screen>
    </KeyboardAvoidingView>
  );
}
