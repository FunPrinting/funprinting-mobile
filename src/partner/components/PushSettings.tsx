/**
 * Push notification UI: the one-time card on the Jobs tab (shown after sign-in, never at launch)
 * and the Notifications section in Settings. The system permission prompt appears only after the
 * partner taps "Turn on", with the explanation already on screen.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Alert, View } from 'react-native';
import { Banner, Button, Card, Row, Section, SwitchRow } from '@/shared/components/ui';
import { dismissPushPrompt, enablePush, openNotificationSettings, pushStore, pushUnavailableReason, refreshPermission, setPushPrefs } from '@/partner/lib/push';
import { useStore } from '@/shared/store';
import { space } from '@/shared/theme';

const WHY = 'Get a notification for new orders and customer messages when this app is closed. Your print station keeps working as before while the app is open.';

function useRefreshOnFocus() {
  useFocusEffect(
    useCallback(() => {
      void refreshPermission();
    }, [])
  );
}

/** Jobs tab card. Hidden once push is on, dismissed, or not possible on this build/phone. */
export function PushPrompt() {
  const push = useStore(pushStore);
  useRefreshOnFocus();
  const on = push.enabled && push.permission === 'granted';
  if (on || push.promptDismissed || push.permission === 'unknown' || pushUnavailableReason()) return null;
  return (
    <Banner
      tone="info"
      title="Get notified about new orders"
      message={WHY}
      action={
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
          <Button
            title="Turn on"
            loading={push.busy}
            onPress={async () => {
              const r = await enablePush();
              if (!r.ok && r.message) Alert.alert('Notifications are off', r.message);
            }}
            style={{ minHeight: 36 }}
          />
          <Button variant="plain" title="Not now" onPress={dismissPushPrompt} style={{ minHeight: 36 }} />
        </View>
      }
    />
  );
}

export function PushSettingsSection() {
  const push = useStore(pushStore);
  useRefreshOnFocus();
  const unavailable = pushUnavailableReason();
  const on = push.enabled && push.permission === 'granted';
  const blocked = push.permission === 'denied' && !push.canAskAgain;

  const footer = unavailable
    ? unavailable
    : push.message
      ? push.message
      : on
        ? 'Sent when this app is closed. Change sounds for each kind in your phone\'s notification settings.'
        : WHY;

  return (
    <Section title="Notifications" footer={footer}>
      <Card>
        {on ? (
          <>
            <SwitchRow first title="New orders" subtitle="When a customer places an order" value={push.prefs.newOrders} onValueChange={(v) => void setPushPrefs({ newOrders: v })} />
            <SwitchRow title="Customer messages" subtitle="When a customer sends you a message" value={push.prefs.chat} onValueChange={(v) => void setPushPrefs({ chat: v })} />
          </>
        ) : blocked ? (
          <Row first title="Notifications are blocked" subtitle="Allow them for FunPrinting Partner in your phone settings" onPress={openNotificationSettings} />
        ) : (
          <Button
            variant="secondary"
            title="Turn on notifications"
            icon={{ ios: 'bell.fill', android: 'notifications' }}
            loading={push.busy}
            disabled={Boolean(unavailable)}
            onPress={() => void enablePush()}
          />
        )}
      </Card>
    </Section>
  );
}
