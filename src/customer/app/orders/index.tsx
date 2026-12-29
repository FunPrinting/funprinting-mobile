import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ErrorBanner, SignInGate } from '@/customer/components/controls';
import { Card, EmptyState, Pill, Screen } from '@/shared/components/ui';
import { formatRupees } from '@/customer/lib/checkout';
import { getOrders, type Order } from '@/customer/lib/data';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { orderTitle, STATUS_LABEL, statusTone } from '@/customer/lib/orderStatus';
import { sessionStore } from '@/customer/lib/session';
import { useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

export default function OrdersScreen() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const [orders, setOrders] = useState<Order[]>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (sessionStore.get().status !== 'signed-in') return;
    setRefreshing(true);
    try {
      const res = await getOrders();
      if (!res.ok) throw new Error(apiError(res, 'Could not load your orders'));
      setOrders(res.data.orders ?? []);
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (session.status !== 'signed-in') {
    return (
      <Screen>
        <SignInGate reason="Sign in to see your orders, pickup times and payments." />
      </Screen>
    );
  }

  return (
    <Screen refreshing={refreshing} onRefresh={load}>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {orders && orders.length === 0 ? <EmptyState icon={{ ios: 'tray', android: 'inbox' }} title="No orders yet" message="Scan a shop's QR code to order your first prints." /> : null}
      {orders?.map((o) => {
        const total = o.pricing?.total ?? o.amount;
        return (
          <Pressable
            key={o._id}
            onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.orderId } })}
            accessibilityRole="button"
            accessibilityLabel={`${orderTitle(o)}, ${STATUS_LABEL[o.status] ?? o.status}`}
            style={({ pressed }) => [pressed && { opacity: 0.7 }]}
          >
            <Card>
              <View style={styles.row}>
                <Text style={[type.headline, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                  {orderTitle(o)}
                </Text>
                {total !== undefined ? <Text style={[type.callout, { color: colors.textSecondary }]}>{formatRupees(total)}</Text> : null}
              </View>
              <View style={styles.row}>
                <Pill label={STATUS_LABEL[o.status] ?? o.status} tone={statusTone(o.status)} />
                <Text style={[type.footnote, { color: colors.textTertiary }]}>
                  #{o.orderId}
                  {o.createdAt ? ` · ${new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                </Text>
              </View>
            </Card>
          </Pressable>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
});
