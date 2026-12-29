import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Chip, ChipGroup, ErrorBanner, SignInGate } from '@/customer/components/controls';
import { AddressPinPicker } from '@/customer/components/maps/AddressPinPicker';
import { Banner, Body, Button, Card, EmptyState, Field, Row, Screen, Section } from '@/shared/components/ui';
import { BINDING_LABEL, selectionMode } from '@/customer/lib/catalog';
import { buildCheckoutBody, CheckoutInputError, formatPaise, formatRupees, parcelWeightKg, type DeliveryChoice, type OrderFile, type PickupChoice, type Slot } from '@/customer/lib/checkout';
import { checkout, getCodEligibility, getDeliveryOptions, getNearby, getSlots, type CodEligibility, type DayAvailability, type DeliveryOptions, type DeliveryPoint } from '@/customer/lib/data';
import { checkoutKeyFor, clearOrder, draftStore } from '@/customer/lib/draft';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { pointToLatLng, type GeoResult, type LatLng } from '@/customer/lib/geo';
import { sessionStore } from '@/customer/lib/session';
import { createStore, useStore } from '@/shared/store';
import { space, type, useTheme } from '@/shared/theme';

type Way = 'pickup' | 'point' | 'delivery';
type Form = {
  name: string;
  phone: string;
  way: Way;
  point?: string;
  slot?: Slot;
  pay: 'online' | 'cod';
  address: { recipientName: string; recipientPhone: string; address: string; flatBuilding: string; landmark: string; city: string; state: string; pinCode: string };
  speed?: DeliveryChoice['speed'];
  /** Optional map pin for home delivery (sent as delivery.location). */
  pin?: LatLng;
};

/** Survives going back to change files. */
const formStore = createStore<Form>({ name: '', phone: '', way: 'pickup', pay: 'online', address: { recipientName: '', recipientPhone: '', address: '', flatBuilding: '', landmark: '', city: '', state: '', pinCode: '' } });

function describe(f: OrderFile): string {
  if (f.kind === 'photo') return `${f.copies} sheet${f.copies === 1 ? '' : 's'}, ${f.perSheet} per sheet`;
  const parts = [f.pageSize, f.color === 'bw' ? 'B&W' : f.color === 'color' ? 'Colour' : 'Mixed colour', f.sided === 'double' ? 'Double-sided' : 'Single-sided', `${f.copies} cop${f.copies === 1 ? 'y' : 'ies'}`];
  if (f.finishing === 'binding' && f.bindingType) parts.push(BINDING_LABEL[f.bindingType]);
  if (f.finishing === 'file') parts.push('Plastic file');
  if (f.lamination) parts.push('Laminated');
  return `${f.pages} page${f.pages === 1 ? '' : 's'} · ${parts.join(' · ')}`;
}

export default function CheckoutScreen() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const draft = useStore(draftStore);
  const form = useStore(formStore);
  const [coords, setCoords] = useState<{ lat: number; lng: number }>();
  const [points, setPoints] = useState<DeliveryPoint[]>([]);
  const [days, setDays] = useState<DayAvailability[]>();
  const [day, setDay] = useState<string>();
  const [slotsError, setSlotsError] = useState<string>();
  const [codResult, setCodResult] = useState<{ key: string; data?: CodEligibility }>();
  const [options, setOptions] = useState<DeliveryOptions & { forPin: string }>();
  const [optionsError, setOptionsError] = useState<{ pin: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const shop = draft.shop;
  const mode = selectionMode(draft.selected, draft.products);
  const files: OrderFile[] = useMemo(
    () => (mode.kind === 'photo' ? (draft.photoSheet ? [draft.photoSheet] : []) : draft.docs.filter((d) => d.status === 'ready')),
    [mode.kind, draft.photoSheet, draft.docs]
  );
  const set = (patch: Partial<Form>) => {
    formStore.set(patch);
    draftStore.set({ checkout: undefined });
  };
  const setAddress = (patch: Partial<Form['address']>) => set({ address: { ...formStore.get().address, ...patch } });
  const fillAddress = (r: GeoResult) =>
    setAddress({
      address: r.address.street || r.label,
      ...(r.address.city ? { city: r.address.city } : {}),
      ...(r.address.state ? { state: r.address.state } : {}),
      ...(/^[1-9]\d{5}$/.test(r.address.zipCode) ? { pinCode: r.address.zipCode } : {}),
    });
  // The delivery pin (if set) is where the parcel goes; otherwise the phone's position
  const deliveryAt = form.pin ?? coords;

  // Name from the account, once
  useEffect(() => {
    if (!formStore.get().name && session.user?.name) formStore.set({ name: session.user.name });
  }, [session.user?.name]);

  // Location (only if already allowed) for pickup points and the shop's own delivery radius
  useEffect(() => {
    if (!shop) return;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        let c: { lat: number; lng: number } | undefined;
        if (perm.granted) {
          const pos = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 });
          if (pos) c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        }
        setCoords(c);
        const res = await getNearby(c);
        if (res.ok) setPoints((res.data.deliveryPoints ?? []).filter((p) => p.partnerId === shop.partnerId));
      } catch {
        // Pickup points are optional
      }
    })();
  }, [shop]);

  const pointName = form.way === 'point' ? form.point : undefined;
  const loadSlots = useCallback(() => {
    if (!shop) return Promise.resolve();
    return getSlots(shop.partnerId, pointName)
      .then((res) => {
        if (!res.ok) throw new Error(apiError(res, 'Could not load pickup times'));
        const open = (res.data.days ?? []).filter((d) => d.slots.some((s) => !s.isFull));
        setSlotsError(undefined);
        setDays(open);
        setDay((cur) => (cur && open.some((d) => d.date === cur) ? cur : open[0]?.date));
      })
      .catch((e) => {
        setDays(undefined);
        setSlotsError(errorMessage(e));
      });
  }, [shop, pointName]);

  useEffect(() => {
    if (form.way !== 'delivery') loadSlots();
  }, [loadSlots, form.way]);

  // Cash on pickup is checked for pickup orders only
  const codKey = shop && form.way !== 'delivery' && session.status === 'signed-in' ? `${shop.partnerId}|${pointName ?? ''}` : '';
  useEffect(() => {
    if (!shop || !codKey) return;
    getCodEligibility({ partnerId: shop.partnerId, pickupPoint: pointName })
      .then((r) => setCodResult({ key: codKey, data: r.ok ? r.data : undefined }))
      .catch(() => setCodResult({ key: codKey }));
  }, [shop, codKey, pointName]);
  const cod = codKey && codResult?.key === codKey ? codResult.data : undefined;

  useEffect(() => {
    if ((form.way === 'delivery' || !cod?.eligible) && form.pay === 'cod') formStore.set({ pay: 'online' });
  }, [form.way, cod, form.pay]);

  // Delivery options once a valid pincode is typed
  const pin = form.address.pinCode.trim();
  useEffect(() => {
    if (!shop || form.way !== 'delivery' || !/^[1-9]\d{5}$/.test(pin)) return;
    let live = true;
    getDeliveryOptions({ partnerId: shop.partnerId, pinCode: pin, weightKg: parcelWeightKg(files), lat: deliveryAt?.lat, lng: deliveryAt?.lng })
      .then((r) => {
        if (!live) return;
        if (!r.ok) throw new Error(apiError(r, 'Could not check delivery'));
        setOptionsError(undefined);
        setOptions({ ...r.data, forPin: pin });
        const ids = [...(r.data.shop ? ['shop'] : []), ...r.data.courier.map((c) => c.id)];
        const cur = formStore.get().speed;
        if (!cur || !ids.includes(cur)) formStore.set({ speed: ids[0] as Form['speed'] });
      })
      .catch((e) => live && setOptionsError({ pin, message: errorMessage(e) }));
    return () => {
      live = false;
    };
  }, [shop, form.way, pin, deliveryAt, files]);

  if (!shop) {
    return (
      <Screen>
        <EmptyState icon={{ ios: 'storefront', android: 'storefront' }} title="Choose a shop first" message="Scan a shop's QR code to start an order." action={<Button title="Back to home" onPress={() => router.dismissTo('/')} />} />
      </Screen>
    );
  }
  if (session.status !== 'signed-in' || !session.user) {
    return (
      <Screen>
        <SignInGate reason="Sign in to place your order and pay." />
      </Screen>
    );
  }
  if (!files.length) {
    return (
      <Screen>
        <EmptyState icon={{ ios: 'doc', android: 'description' }} title="Nothing to order yet" message="Add your files or photos first." action={<Button title="Back" onPress={() => router.back()} />} />
      </Screen>
    );
  }

  const result = draft.checkout;
  const daySlots = days?.find((d) => d.date === day)?.slots ?? [];

  const place = async () => {
    setError(undefined);
    let delivery: PickupChoice | DeliveryChoice;
    if (form.way === 'delivery') {
      if (!form.speed) {
        setError(options ? 'This shop does not deliver to this pincode. Choose pickup instead.' : 'Enter your pincode to check delivery.');
        return;
      }
      delivery = { type: 'delivery', partnerId: shop.partnerId, shopId: shop.id, speed: form.speed, ...form.address, location: deliveryAt };
    } else {
      delivery = { type: 'pickup', partnerId: shop.partnerId, shopId: shop.id, pickupPoint: form.way === 'point' ? form.point : undefined, slot: form.slot };
    }
    const input = { customer: { name: form.name, phone: form.phone, email: session.user!.email }, files, delivery, paymentMethod: form.pay };
    let body;
    try {
      // The same order gets the same key, so a retry never creates a second order
      body = buildCheckoutBody({ idempotencyKey: 'pending-key', ...input });
      body = { ...body, idempotencyKey: checkoutKeyFor(JSON.stringify({ ...body, idempotencyKey: undefined })) };
    } catch (e) {
      setError(e instanceof CheckoutInputError ? e.message : errorMessage(e));
      return;
    }
    setBusy(true);
    try {
      const res = await checkout(body);
      if (!res.ok || !res.data?.referenceId) throw new Error(apiError(res, 'Could not place the order'));
      if (res.data.isCod) {
        const orderId = res.data.orderId ?? res.data.referenceId;
        clearOrder();
        router.dismissTo('/');
        router.push({ pathname: '/orders/[id]', params: { id: orderId, placed: '1' } });
        return;
      }
      draftStore.set({ checkout: res.data });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const pay = () => {
    if (!result) return;
    router.push({ pathname: '/payment/[ref]', params: { ref: result.referenceId, url: result.paymentUrl, orderId: result.orderId ?? '' } });
  };

  const wayOptions: { value: Way; label: string }[] = [{ value: 'pickup', label: 'Pickup at shop' }];
  if (points.length) wayOptions.push({ value: 'point', label: 'Pickup point' });
  wayOptions.push({ value: 'delivery', label: 'Home delivery' });

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Screen>
        <Section title={`Order at ${shop.name}`}>
          <Card style={{ paddingVertical: space.xs }}>
            {files.map((f, i) => (
              <Row key={f.receipt} first={i === 0} title={f.name} subtitle={describe(f)} />
            ))}
          </Card>
        </Section>

        <Section title="Your details">
          <Card>
            <Field label="Name" value={form.name} onChangeText={(t) => set({ name: t })} autoComplete="name" textContentType="name" />
            <Field label="Phone" value={form.phone} onChangeText={(t) => set({ phone: t })} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" hint="The shop calls this number if there is a problem with your order." />
            <Body tone="tertiary">Email: {session.user.email}</Body>
          </Card>
        </Section>

        <Section title="How you get it">
          <Card>
            <ChipGroup label="Collection" value={form.way} options={wayOptions} onChange={(v: Way) => set({ way: v, slot: undefined, point: v === 'point' ? (form.point ?? points[0]?.name) : undefined })} />
            {form.way === 'point' ? <ChipGroup label="Pickup point" value={form.point ?? ''} options={points.map((p) => ({ value: p.name, label: p.name }))} onChange={(v: string) => set({ point: v, slot: undefined })} /> : null}

            {form.way !== 'delivery' ? (
              <View style={{ gap: space.sm }}>
                <Text style={[type.footnote, { color: colors.textSecondary }]}>Pickup time (optional)</Text>
                {slotsError ? <ErrorBanner message={slotsError} onRetry={loadSlots} /> : null}
                {days && days.length === 0 ? <Body tone="tertiary">No pickup times to book. Collect it when the shop says it&apos;s ready.</Body> : null}
                {days && days.length > 0 ? (
                  <>
                    <View style={styles.chips}>
                      {days.map((d) => (
                        <Chip key={d.date} label={d.isToday ? 'Today' : d.isTomorrow ? 'Tomorrow' : `${d.weekdayShort} ${d.dayNumber} ${d.monthShort}`} selected={d.date === day} onPress={() => setDay(d.date)} />
                      ))}
                    </View>
                    <View style={styles.chips}>
                      <Chip label="When ready" selected={!form.slot} onPress={() => set({ slot: undefined })} />
                      {daySlots.map((s) => (
                        <Chip
                          key={s.id}
                          label={`${s.label || `${s.startTime}–${s.endTime}`}${s.remaining !== null && s.remaining <= 3 ? ` (${s.remaining} left)` : ''}`}
                          disabled={s.isFull}
                          selected={form.slot?.slotId === s.id && form.slot?.date === day}
                          onPress={() => set({ slot: { date: day!, slotId: s.id, label: s.label, startTime: s.startTime, endTime: s.endTime } })}
                        />
                      ))}
                    </View>
                  </>
                ) : null}
              </View>
            ) : (
              <View style={{ gap: space.md }}>
                <AddressPinPicker value={form.pin} near={coords ?? pointToLatLng(shop.location) ?? undefined} onChange={(p) => set({ pin: p })} onAddress={fillAddress} />
                <Field label="Recipient name" value={form.address.recipientName} onChangeText={(t) => setAddress({ recipientName: t })} autoComplete="name" />
                <Field label="Recipient phone" value={form.address.recipientPhone} onChangeText={(t) => setAddress({ recipientPhone: t })} keyboardType="phone-pad" />
                <Field label="Address" value={form.address.address} onChangeText={(t) => setAddress({ address: t })} autoComplete="street-address" />
                <Field label="Flat / building (optional)" value={form.address.flatBuilding} onChangeText={(t) => setAddress({ flatBuilding: t })} />
                <Field label="Landmark (optional)" value={form.address.landmark} onChangeText={(t) => setAddress({ landmark: t })} />
                <Field label="City" value={form.address.city} onChangeText={(t) => setAddress({ city: t })} />
                <Field label="State" value={form.address.state} onChangeText={(t) => setAddress({ state: t })} />
                <Field label="Pincode" value={form.address.pinCode} onChangeText={(t) => setAddress({ pinCode: t.replace(/\D/g, '').slice(0, 6) })} keyboardType="number-pad" maxLength={6} autoComplete="postal-code" />
                {optionsError && optionsError.pin === pin ? <ErrorBanner message={optionsError.message} /> : null}
                {options && options.forPin === pin ? (
                  options.courier.length || options.shop ? (
                    <ChipGroup
                      label="Delivery"
                      value={form.speed ?? ''}
                      options={[
                        ...(options.shop ? [{ value: 'shop', label: `By the shop · ${formatRupees(options.shop.fee)}` }] : []),
                        ...options.courier.map((c) => ({ value: c.id, label: `${c.label} · ${formatRupees(c.deliveryCharge)}` })),
                      ]}
                      onChange={(v: string) => set({ speed: v as Form['speed'] })}
                    />
                  ) : (
                    <Banner tone="warning" title="No delivery to this pincode" message="Choose pickup instead." />
                  )
                ) : null}
              </View>
            )}
          </Card>
        </Section>

        <Section title="Payment">
          <Card>
            <ChipGroup
              label="Pay with"
              value={form.pay}
              options={[
                { value: 'online', label: 'Pay online (UPI, card)' },
                { value: 'cod', label: cod?.eligible ? `Cash at pickup${cod.cashFee ? ` (+${formatRupees(cod.cashFee)})` : ''}` : 'Cash at pickup', disabled: !cod?.eligible || form.way === 'delivery' },
              ]}
              onChange={(v: 'online' | 'cod') => set({ pay: v })}
            />
            {cod && !cod.eligible && form.way !== 'delivery' && cod.reason ? <Body tone="tertiary">Cash at pickup: {cod.reason}</Body> : null}
            {form.pay === 'cod' && cod?.eligible ? <Body tone="tertiary">The shop confirms cash orders before printing. Orders up to {formatRupees(cod.maxOrderAmount)}.</Body> : null}
          </Card>
        </Section>

        {result ? (
          <Section title="Price from the shop">
            <Card>
              <Row first title="Printing and delivery" value={formatPaise(result.amounts.subtotal)} />
              {result.amounts.fee ? <Row title="Payment fee" value={formatPaise(result.amounts.fee)} /> : null}
              <Row title="Total" value={formatPaise(result.amounts.total)} />
              <Body tone="tertiary">Your order {result.orderId ? `#${result.orderId} ` : ''}is saved and waits for payment. This is the final price; nothing is charged until you pay.</Body>
            </Card>
          </Section>
        ) : (
          <Body tone="tertiary">The shop&apos;s price is worked out when you tap the button below and shown here before you pay.</Body>
        )}
        {error ? <ErrorBanner message={error} /> : null}
        <View style={{ height: 80 }} />
      </Screen>
      <SafeAreaView edges={['bottom']} style={[styles.bottom, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
        {result ? (
          <Button title={`Pay ${formatPaise(result.amounts.total)}`} onPress={pay} icon={{ ios: 'lock.fill', android: 'lock' }} />
        ) : (
          <Button title={form.pay === 'cod' ? 'Place order' : 'See price and pay'} loading={busy} onPress={place} />
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  bottom: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
