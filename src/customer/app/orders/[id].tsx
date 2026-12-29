import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { ErrorBanner, SignInGate } from '@/customer/components/controls';
import { PushOffer } from '@/customer/components/PushPrompt';
import { Banner, Body, Button, Card, Icon, Pill, Row, Screen, Section } from '@/shared/components/ui';
import { openChat } from '@/customer/lib/chat';
import { formatRupees } from '@/customer/lib/checkout';
import { confirmPickup, getOrder, payOrder, type Order } from '@/customer/lib/data';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { orderUpdates } from '@/customer/lib/notificationRouting';
import { canConfirmPickup, needsPayment, orderTitle, STATUS_LABEL, statusTone, timeline } from '@/customer/lib/orderStatus';
import { sessionStore } from '@/customer/lib/session';
import { useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

function slotText(o: Order): string | undefined {
  const s = o.deliveryOption?.scheduledSlot;
  if (!s) return undefined;
  const date = new Date(`${s.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = s.startTime && s.endTime ? `${s.startTime}–${s.endTime}` : s.label;
  return [date, time].filter(Boolean).join(', ');
}

export default function OrderScreen() {
  const { colors } = useTheme();
  const { id, placed } = useLocalSearchParams<{ id: string; placed?: string }>();
  const session = useStore(sessionStore);
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState<string>();
  const [notFound, setNotFound] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState<'pay' | 'pickup'>();

  const load = useCallback(async () => {
    if (sessionStore.get().status !== 'signed-in' || !id) return;
    setRefreshing(true);
    try {
      const res = await getOrder(id);
      if (res.status === 404) {
        setNotFound(true);
        return;
      }
      if (!res.ok || !res.data?.order) throw new Error(apiError(res, 'Could not load the order'));
      setOrder(res.data.order);
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // A push notification about this order (while the screen is open) reloads it
  const orderNo = order?.orderId;
  const orderDbId = order?._id;
  useEffect(() => {
    const unsubscribe = orderUpdates.subscribe(() => {
      const u = orderUpdates.get().orderId;
      if (u && (u === id || u === orderNo || u === orderDbId)) load();
    });
    return () => {
      unsubscribe();
    };
  }, [id, orderNo, orderDbId, load]);

  if (session.status !== 'signed-in') {
    return (
      <Screen>
        <SignInGate reason="Sign in with the account that placed this order to see it." />
      </Screen>
    );
  }
  if (notFound) {
    return (
      <Screen>
        <Banner tone="warning" title="Order not found" message="It may belong to a different account. Sign in with the account that placed it." />
        <Button title="My orders" variant="secondary" onPress={() => router.replace('/orders')} />
      </Screen>
    );
  }
  if (!order) {
    return (
      <Screen>
        {error ? <ErrorBanner message={error} onRetry={load} /> : <ActivityIndicator style={{ marginTop: space.xxl }} accessibilityLabel="Loading order" />}
      </Screen>
    );
  }

  const total = order.pricing?.total ?? order.amount;
  const partner = order.partnerInfo;
  const phone = partner?.phoneNumbers?.find(Boolean);
  const address = [partner?.address?.street, partner?.address?.city].filter(Boolean).join(', ');
  const steps = timeline(order);
  const stopped = order.status === 'cancelled' || order.status === 'refunded';

  const pay = async () => {
    setActing('pay');
    try {
      const res = await payOrder(order.orderId);
      if (!res.ok || !res.data?.referenceId) throw new Error(apiError(res, 'Could not start the payment'));
      router.push({ pathname: '/payment/[ref]', params: { ref: res.data.referenceId, url: res.data.paymentUrl, orderId: order.orderId } });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setActing(undefined);
    }
  };

  const pickup = () => {
    Alert.alert('Confirm pickup', 'Only confirm once you have your prints in hand.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'I have my prints',
        onPress: async () => {
          setActing('pickup');
          try {
            const res = await confirmPickup(order.orderId);
            if (!res.ok) throw new Error(apiError(res, 'Could not confirm pickup'));
            await load();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setActing(undefined);
          }
        },
      },
    ]);
  };

  return (
    <Screen refreshing={refreshing} onRefresh={load}>
      <Stack.Screen options={{ title: `#${order.orderId}` }} />
      {placed ? <Banner tone="success" title="Order placed" message={order.paymentMethod === 'cod' ? 'The shop confirms cash orders before printing. You pay at pickup.' : undefined} /> : null}
      {placed ? <PushOffer /> : null}
      <Card>
        <Text style={[type.headline, { color: colors.text }]} numberOfLines={2}>
          {orderTitle(order)}
        </Text>
        <View style={styles.row}>
          <Pill label={STATUS_LABEL[order.status] ?? order.status} tone={statusTone(order.status)} />
          {total !== undefined ? <Text style={[type.callout, { color: colors.textSecondary }]}>{formatRupees(total)}</Text> : null}
        </View>
        <Body tone="tertiary">
          {order.paymentMethod === 'cod'
            ? order.paymentStatus === 'completed'
              ? 'Paid in cash'
              : 'Cash at pickup'
            : order.paymentStatus === 'completed'
              ? 'Paid online'
              : order.paymentStatus === 'refunded'
                ? 'Refunded'
                : 'Not paid yet'}
        </Body>
      </Card>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {needsPayment(order) ? <Button title="Complete payment" loading={acting === 'pay'} onPress={pay} icon={{ ios: 'lock.fill', android: 'lock' }} /> : null}
      {canConfirmPickup(order) ? <Button title="I've picked up my order" loading={acting === 'pickup'} onPress={pickup} icon={{ ios: 'checkmark.seal', android: 'verified' }} /> : null}
      {order.deliveryOption?.type === 'pickup' && order.paymentMethod === 'cod' && order.paymentStatus !== 'completed' && (order.status === 'printed' || order.status === 'ready_for_pickup') ? (
        <Banner tone="info" title="Pay at the counter" message={`Pay ${total !== undefined ? formatRupees(total) : 'the amount'} in cash; the shop confirms it and hands over your prints.`} />
      ) : null}

      {!stopped ? (
        <Section title="Progress">
          <Card>
            {steps.map((s) => (
              <View key={s.key} style={styles.step} accessible accessibilityLabel={`${s.label}: ${s.state === 'done' ? 'done' : s.state === 'current' ? 'in progress' : 'not yet'}`}>
                <Icon
                  name={s.state === 'done' ? { ios: 'checkmark.circle.fill', android: 'check_circle' } : s.state === 'current' ? { ios: 'circle.inset.filled', android: 'radio_button_checked' } : { ios: 'circle', android: 'radio_button_unchecked' }}
                  color={s.state === 'todo' ? colors.textTertiary : colors.primary}
                />
                <Text style={[type.body, { color: s.state === 'todo' ? colors.textTertiary : colors.text }]}>{s.label}</Text>
              </View>
            ))}
          </Card>
        </Section>
      ) : null}

      <Section title={order.deliveryOption?.type === 'delivery' ? 'Delivery' : 'Pickup'}>
        <Card style={{ paddingVertical: space.xs }}>
          {order.deliveryOption?.type === 'delivery' ? (
            <Row first title="Deliver to" subtitle={[order.deliveryOption.address, order.deliveryOption.city, order.deliveryOption.pinCode].filter(Boolean).join(', ')} />
          ) : (
            <>
              <Row first title={order.deliveryOption?.partnerDeliveryPoint ? 'Pickup point' : 'Pickup at'} subtitle={order.deliveryOption?.partnerDeliveryPoint || partner?.businessName || 'The shop'} />
              <Row title="Pickup time" subtitle={slotText(order) ?? 'When the shop says it’s ready'} />
            </>
          )}
        </Card>
      </Section>

      <Section title="Shop">
        <Card style={{ paddingVertical: space.xs }}>
          <Row first title={partner?.businessName ?? 'Print shop'} subtitle={address || undefined} />
          {phone ? <Row title="Call the shop" subtitle={phone} icon={{ ios: 'phone', android: 'call' }} onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`)} /> : null}
          <Row title="Chat with shop" icon={{ ios: 'bubble.left.and.bubble.right', android: 'chat' }} onPress={() => openChat(order.shopCode, order.orderId)} />
        </Card>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 32 },
});
