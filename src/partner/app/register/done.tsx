import { finishOnboarding } from '@/partner/lib/onboardingClient';
import { Button, EmptyState, Screen } from '@/shared/components/ui';

/** Registered: the shop waits for FunPrinting's approval; the partner can already look around the app. */
export default function DoneStep() {
  return (
    <Screen>
      <EmptyState
        icon={{ ios: 'checkmark.seal.fill', android: 'verified' }}
        title="Your shop is submitted for approval"
        message="FunPrinting checks new shops, usually within a day. Meanwhile you can set up prices, printers and payouts in the app."
        action={<Button title="Open the app" onPress={finishOnboarding} />}
      />
    </Screen>
  );
}
