/**
 * Asks for notifications in context: after an order is placed, and in Account. The system prompt
 * only appears after "Turn on notifications".
 */
import { useEffect } from 'react';
import { Linking } from 'react-native';
import { Banner, Body, Button, Card, Row } from '@/shared/components/ui';
import { dismissPushPrompt, enablePush, PUSH_WHY, pushStore, refreshPushState, shouldOfferPush } from '@/customer/lib/push';
import { useStore } from '@/shared/store';
import { space } from '@/shared/theme';

/** Card on the order screen right after the first order; hidden once decided or dismissed. */
export function PushOffer() {
  const push = useStore(pushStore);
  useEffect(() => {
    refreshPushState().catch(() => undefined);
  }, []);
  if (!shouldOfferPush(push)) return null;
  return (
    <Card tone="primary">
      <Body tone="primary">{PUSH_WHY} We send a notification when the shop accepts, prints and has your order ready.</Body>
      <Button title="Turn on notifications" loading={push.busy} onPress={enablePush} icon={{ ios: 'bell.badge', android: 'notifications_active' }} />
      <Button title="Not now" variant="plain" onPress={dismissPushPrompt} />
    </Card>
  );
}

/** Account row: state of order notifications with the action that fits. */
export function PushSettingsRow() {
  const push = useStore(pushStore);
  useEffect(() => {
    refreshPushState().catch(() => undefined);
  }, []);
  const on = push.permission === 'granted' && push.registered;
  const blocked = push.permission === 'denied' && !push.canAskAgain;
  return (
    <>
      <Card style={{ paddingVertical: space.xs }}>
        <Row
          first
          title="Order notifications"
          subtitle={push.permission === 'unavailable' ? 'Not available on this device' : on ? `On. ${PUSH_WHY}` : blocked ? 'Turned off in Settings' : PUSH_WHY}
          icon={{ ios: on ? 'bell.fill' : 'bell.slash', android: on ? 'notifications' : 'notifications_off' }}
          value={on ? 'On' : undefined}
          onPress={on || push.permission === 'unavailable' ? undefined : blocked ? () => Linking.openSettings().catch(() => undefined) : enablePush}
        />
      </Card>
      {push.message && !on ? <Banner tone="warning" title={push.message} /> : null}
    </>
  );
}
