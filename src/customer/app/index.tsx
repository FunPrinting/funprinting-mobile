import * as Location from 'expo-location';
import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip, ErrorBanner } from '@/customer/components/controls';
import { ShopsMap } from '@/customer/components/maps/ShopsMap';
import { Body, Button, Card, Field, Icon, Row, Screen, Section } from '@/shared/components/ui';
import { WEB_HOSTS } from '@/shared/config';
import { getNearby, type NearbyShop } from '@/customer/lib/data';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { formatDistance, shopMarkers, type LatLng } from '@/customer/lib/geo';
import { parseShopCode } from '@/customer/lib/links';
import { radius, space, type, useTheme } from '@/shared/theme';

type Nearby = { state: 'idle' | 'asking' | 'denied' | 'loading' | 'done' | 'error'; shops: NearbyShop[]; at?: LatLng; error?: string };

const km = formatDistance;
const LIST_LIMIT = 10;

export default function Home() {
  const { colors } = useTheme();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [nearby, setNearby] = useState<Nearby>({ state: 'idle', shops: [] });
  const [view, setView] = useState<'list' | 'map'>('list');
  const [mapFailed, setMapFailed] = useState(false);
  const markers = useMemo(() => shopMarkers(nearby.shops), [nearby.shops]);

  const load = useCallback(async (ask: boolean) => {
    try {
      let perm = await Location.getForegroundPermissionsAsync();
      if (!perm.granted && ask && perm.canAskAgain) {
        setNearby((n) => ({ ...n, state: 'asking' }));
        perm = await Location.requestForegroundPermissionsAsync();
      }
      if (!perm.granted) {
        setNearby({ state: ask ? 'denied' : 'idle', shops: [] });
        return;
      }
      setNearby((n) => ({ ...n, state: 'loading' }));
      const pos = (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const res = await getNearby({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      if (!res.ok) throw new Error(apiError(res, 'Could not load shops'));
      setNearby({ state: 'done', shops: res.data.shops ?? [], at: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
    } catch (e) {
      setNearby({ state: 'error', shops: [], error: errorMessage(e) });
    }
  }, []);

  // Shops appear by themselves only if location is already allowed; otherwise on request
  useEffect(() => {
    Location.getForegroundPermissionsAsync()
      .then((p) => (p.granted ? load(false) : undefined))
      .catch(() => undefined);
  }, [load]);

  const openCode = () => {
    const parsed = parseShopCode(code, WEB_HOSTS);
    if (!parsed) {
      setCodeError('Enter the 6-character code printed under the QR code.');
      return;
    }
    setCodeError(undefined);
    setCode('');
    router.push({ pathname: '/s/[code]', params: { code: parsed } });
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/account')} accessibilityRole="button" accessibilityLabel="Account" hitSlop={12}>
              <Icon name={{ ios: 'person.crop.circle', android: 'account_circle' }} size={26} color={colors.primary} />
            </Pressable>
          ),
        }}
      />
      <Screen>
        <Pressable
          onPress={() => router.push('/scan')}
          accessibilityRole="button"
          accessibilityLabel="Scan shop QR"
          accessibilityHint="Opens the camera to scan the QR code on a print shop's poster"
          style={({ pressed }) => [styles.scan, { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}
        >
          <Icon name={{ ios: 'qrcode.viewfinder', android: 'qr_code_scanner' }} size={44} color={colors.onPrimary} />
          <Text style={[type.title, { color: colors.onPrimary }]}>Scan shop QR</Text>
          <Text style={[type.subhead, { color: colors.onPrimary, opacity: 0.85, textAlign: 'center' }]}>Point your camera at the poster in the shop to order prints there.</Text>
        </Pressable>

        <Card>
          <Field
            label="Or type the shop code"
            value={code}
            onChangeText={(t) => {
              setCode(t.toUpperCase());
              setCodeError(undefined);
            }}
            placeholder="e.g. AB7K9Q"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={80}
            returnKeyType="go"
            onSubmitEditing={openCode}
            hint={codeError}
          />
          <Button title="Open shop" variant="secondary" onPress={openCode} disabled={!code.trim()} />
        </Card>

        <Section title="My orders">
          <Card style={{ paddingVertical: space.xs }}>
            <Row first title="My orders" subtitle="Status, pickup and payment" icon={{ ios: 'list.bullet.rectangle', android: 'receipt_long' }} onPress={() => router.push('/orders')} />
          </Card>
        </Section>

        <Section
          title="Shops near you"
          action={
            nearby.shops.length > 0 && markers.length > 0 && !mapFailed ? (
              <View style={styles.toggle} accessibilityRole="radiogroup" accessibilityLabel="Show shops as">
                <Chip label="List" selected={view === 'list'} onPress={() => setView('list')} />
                <Chip label="Map" selected={view === 'map'} onPress={() => setView('map')} />
              </View>
            ) : null
          }
        >
          {nearby.state === 'done' && nearby.shops.length === 0 ? <Body>No FunPrinting shops near you yet. Scan a shop&apos;s QR code instead.</Body> : null}
          {nearby.state === 'error' && nearby.error ? <ErrorBanner message={nearby.error} onRetry={() => load(false)} /> : null}
          {nearby.state === 'idle' || nearby.state === 'asking' || nearby.state === 'denied' ? (
            <Card>
              <Body>
                {nearby.state === 'denied'
                  ? 'Location is off for FunPrinting. You can turn it on in Settings, or scan a shop’s QR code.'
                  : 'Allow location to see print shops near you. Your location is used only for this list and to check home delivery.'}
              </Body>
              {nearby.state !== 'denied' ? <Button title="Show shops near me" variant="secondary" loading={nearby.state === 'asking'} onPress={() => load(true)} icon={{ ios: 'location', android: 'near_me' }} /> : null}
            </Card>
          ) : null}
          {nearby.state === 'loading' ? <Body>Finding shops near you…</Body> : null}
          {mapFailed && nearby.shops.length > 0 ? <Body tone="tertiary">The map could not load on this phone, so shops are shown as a list.</Body> : null}
          {nearby.shops.length > 0 && view === 'map' && !mapFailed && markers.length > 0 ? (
            <ShopsMap
              shops={markers}
              user={nearby.at}
              onOpen={(c) => router.push({ pathname: '/s/[code]', params: { code: c } })}
              onFail={() => {
                setMapFailed(true);
                setView('list');
              }}
              fallback={null}
            />
          ) : null}
          {nearby.shops.length > 0 && (view === 'list' || mapFailed || markers.length === 0) ? (
            <Card style={{ paddingVertical: space.xs }}>
              {nearby.shops.slice(0, LIST_LIMIT).map((s, i) => (
                <Row
                  key={s.shopId}
                  first={i === 0}
                  title={s.name}
                  subtitle={[s.address?.street, s.address?.city].filter(Boolean).join(', ') || s.businessName}
                  value={km(s.distance)}
                  onPress={() => router.push({ pathname: '/s/[code]', params: { code: s.code } })}
                  accessibilityLabel={`${s.name}${s.distance !== undefined ? `, ${km(s.distance)} away` : ''}`}
                />
              ))}
            </Card>
          ) : null}
        </Section>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  toggle: { flexDirection: 'row', gap: space.xs },
  scan: { borderRadius: radius.lg, padding: space.xl, alignItems: 'center', gap: space.sm, minHeight: 180, justifyContent: 'center' },
});
