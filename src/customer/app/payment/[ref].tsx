import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { ErrorBanner } from '@/customer/components/controls';
import { Banner, Body, Button, Card, EmptyState, Row, Screen } from '@/shared/components/ui';
import { formatPaise } from '@/customer/lib/checkout';
import { getPayment, payOrder, type PaymentInfo } from '@/customer/lib/data';
import { clearOrder } from '@/customer/lib/draft';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { space } from '@/shared/theme';

const POLL_MS = 4000;
const POLL_FOR_MS = 15 * 60_000;

/**
 * Razorpay Payment Link flow. The link's callback_url is the website's
 * /api/payments/callback (then /payment/status/<ref>), not the app, so the browser cannot
 * bring the customer back by itself. The app opens the link in an in-app browser and polls
 * GET /api/payments/<ref> while it is in the foreground until the payment is settled.
 */
export default function PaymentScreen() {
  const params = useLocalSearchParams<{ ref: string; url?: string; orderId?: string }>();
  const [ref, setRef] = useState(params.ref);
  const [payment, setPayment] = useState<PaymentInfo>();
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const opened = useRef(false);
  const started = useRef(0);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const res = await getPayment(ref);
      if (!res.ok || !res.data?.payment) throw new Error(apiError(res, 'Could not check the payment'));
      setPayment(res.data.payment);
      setError(undefined);
      if (res.data.payment.status === 'paid') clearOrder();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }, [ref]);

  const open = useCallback(
    async (url?: string) => {
      const link = url || payment?.paymentUrl || params.url;
      if (!link || !/^https:\/\//.test(link)) return;
      await WebBrowser.openBrowserAsync(link, { dismissButtonStyle: 'done', enableBarCollapsing: true }).catch(() => undefined);
      // iOS resolves when the browser closes; Android resolves at once and polling takes over
      check();
    },
    [payment?.paymentUrl, params.url, check]
  );

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    started.current = Date.now();
    open(params.url);
  }, [open, params.url]);

  const settled = payment && payment.status !== 'created';

  useEffect(() => {
    if (settled) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && Date.now() - started.current < POLL_FOR_MS) check();
    }, POLL_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [settled, check]);

  const orderId = payment?.orderId || params.orderId;

  const retry = async () => {
    if (!orderId) return;
    setRetrying(true);
    try {
      const res = await payOrder(orderId);
      if (!res.ok || !res.data?.referenceId) throw new Error(apiError(res, 'Could not start a new payment'));
      setRef(res.data.referenceId);
      setPayment(undefined);
      started.current = Date.now();
      open(res.data.paymentUrl);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRetrying(false);
    }
  };

  const viewOrder = () => {
    router.dismissTo('/');
    // placed=1: the order screen offers order notifications after the first paid order
    if (orderId) router.push({ pathname: '/orders/[id]', params: payment?.status === 'paid' ? { id: orderId, placed: '1' } : { id: orderId } });
  };

  if (payment?.status === 'paid') {
    return (
      <Screen>
        <EmptyState
          icon={{ ios: 'checkmark.circle.fill', android: 'check_circle' }}
          title="Payment received"
          message={`Paid ${formatPaise(payment.amounts.total)}. The shop will start on your order; you'll see its progress in My orders.`}
          action={<Button title="View order" onPress={viewOrder} />}
        />
      </Screen>
    );
  }

  if (payment && (payment.status === 'expired' || payment.status === 'cancelled')) {
    return (
      <Screen>
        <Banner tone="danger" title={payment.status === 'expired' ? 'The payment link expired' : 'The payment was cancelled'} message="Nothing was charged. You can try again." />
        {error ? <ErrorBanner message={error} /> : null}
        <Button title="Try again" loading={retrying} onPress={retry} disabled={!orderId} />
        <Button title="View order" variant="secondary" onPress={viewOrder} />
      </Screen>
    );
  }

  if (payment && (payment.status === 'refunded' || payment.status === 'partially_refunded')) {
    return (
      <Screen>
        <Banner tone="info" title="This payment was refunded" />
        <Button title="View order" onPress={viewOrder} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
        <ActivityIndicator size="large" accessibilityLabel="Waiting for payment" />
        <Body>Waiting for your payment. Finish paying in the browser; this screen updates by itself.</Body>
      </View>
      {payment ? (
        <Card>
          <Row first title="Amount" value={formatPaise(payment.amounts.total)} />
          {orderId ? <Row title="Order" value={`#${orderId}`} /> : null}
        </Card>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={check} /> : null}
      <Button title="Open payment page" onPress={() => open()} icon={{ ios: 'safari', android: 'open_in_browser' }} />
      <Button title="I've paid, check now" variant="secondary" loading={checking} onPress={check} />
      <Button title="Pay later" variant="plain" onPress={viewOrder} accessibilityHint="Your order is saved; you can pay from My orders" />
    </Screen>
  );
}
