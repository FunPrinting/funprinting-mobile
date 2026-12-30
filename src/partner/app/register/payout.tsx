import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { PayoutForm } from '@/partner/components/PayoutForm';
import { onboardingStore } from '@/partner/lib/onboardingClient';
import { Body, Button, Screen, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';

/** Step 3: payout details with the new partner session, or skip (cash orders work without them). */
export default function PayoutStep() {
  const { shop } = useStore(onboardingStore);
  const done = () => router.replace('/register/done');
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <Section title="Step 3 of 3 · Get paid for online orders">
          <Body>Add a UPI ID or bank account so FunPrinting can pay you for orders customers pay online.</Body>
        </Section>
        <PayoutForm initialName={shop?.ownerName} submitLabel="Save and continue" onSaved={done} />
        <Button title="Skip for now" variant="plain" onPress={done} />
        <Body tone="tertiary">You can take cash (COD) orders without this, and add it later in Settings → Payouts.</Body>
      </Screen>
    </KeyboardAvoidingView>
  );
}
