import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorBanner, ServiceCard } from '@/customer/components/controls';
import { ShopLocation } from '@/customer/components/maps/ShopLocation';
import { Banner, Body, Button, EmptyState, Icon } from '@/shared/components/ui';
import { CATEGORY_TITLE, groupByCategory, selectionMode, toggleProduct, type CatalogProduct, type PublicShop } from '@/customer/lib/catalog';
import { openChat } from '@/customer/lib/chat';
import { getShop } from '@/customer/lib/data';
import { draftStore, startDraft } from '@/customer/lib/draft';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { pointToLatLng } from '@/customer/lib/geo';
import { normaliseShopCode } from '@/customer/lib/links';
import { useStore } from '@/shared/store';
import { radius, space, type, useTheme } from '@/shared/theme';

function chunk<T>(items: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

export default function ShopScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ code: string }>();
  const code = normaliseShopCode(params.code);
  const draft = useStore(draftStore);
  const [state, setState] = useState<{ loading: boolean; error?: string; notFound?: boolean; shop?: PublicShop; products?: CatalogProduct[] }>({ loading: true });

  const load = useCallback(async () => {
    if (!code) {
      setState({ loading: false, notFound: true });
      return;
    }
    setState((s) => ({ ...s, loading: true, error: undefined }));
    try {
      const res = await getShop(code);
      if (res.status === 404) return setState({ loading: false, notFound: true });
      if (!res.ok || !res.data?.shop) return setState({ loading: false, error: apiError(res, 'Could not load the shop') });
      startDraft(res.data.shop, res.data.products ?? []);
      setState({ loading: false, shop: res.data.shop, products: res.data.products ?? [] });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorMessage(e) }));
    }
  }, [code]);

  useEffect(() => {
    load();
  }, [load]);

  if (state.loading && !state.shop) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator accessibilityLabel="Loading shop" />
      </View>
    );
  }

  if (state.notFound) {
    return (
      <View style={{ flex: 1, padding: space.lg, backgroundColor: colors.background }}>
        <EmptyState
          icon={{ ios: 'storefront', android: 'storefront' }}
          title="Shop not found"
          message="We could not find this shop. Check the code on the poster, or choose a shop near you."
          action={<Button title="Back to home" variant="secondary" onPress={() => router.dismissTo('/')} />}
        />
      </View>
    );
  }

  if (!state.shop) {
    return (
      <View style={{ flex: 1, padding: space.lg, backgroundColor: colors.background }}>
        <ErrorBanner message={state.error ?? 'Could not load the shop'} onRetry={load} />
      </View>
    );
  }

  const shop = state.shop;
  const products = state.products ?? [];
  const selected = draft.shop?.id === shop.id ? draft.selected : [];
  const mode = selectionMode(selected, products);
  const address = [shop.address.street, shop.address.city, shop.address.state, shop.address.zipCode].filter(Boolean).join(', ');
  const at = pointToLatLng(shop.location);

  const toggle = (p: CatalogProduct) => draftStore.set({ selected: toggleProduct(selected, p.id, products), checkout: undefined });

  const next = () => {
    if (mode.kind === 'documents') router.push('/order/documents');
    else if (mode.kind === 'photo') router.push('/order/photos');
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ title: shop.name }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 140 }} contentInsetAdjustmentBehavior="automatic">
        <View style={[styles.header, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[type.title, { color: colors.text }]} accessibilityRole="header">
            {shop.name}
          </Text>
          {shop.businessName && shop.businessName !== shop.name ? <Body>{shop.businessName}</Body> : null}
          {address ? (
            <View style={styles.line}>
              <Icon name={{ ios: 'mappin.and.ellipse', android: 'location_on' }} size={16} />
              <Text style={[type.subhead, { color: colors.textSecondary, flex: 1 }]}>{address}</Text>
            </View>
          ) : null}
          {shop.openHours ? (
            <View style={styles.line}>
              <Icon name={{ ios: 'clock', android: 'schedule' }} size={16} />
              <Text style={[type.subhead, { color: colors.textSecondary, flex: 1 }]}>{shop.openHours}</Text>
            </View>
          ) : null}
          {at ? <ShopLocation at={at} name={shop.name} /> : null}
          <Button title="Chat with shop" variant="plain" icon={{ ios: 'bubble.left.and.bubble.right', android: 'chat' }} onPress={() => openChat(shop.code)} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} />
        </View>

        {state.error ? <ErrorBanner message={state.error} onRetry={load} /> : null}
        {products.length === 0 ? <Banner tone="warning" title="This shop is not taking orders right now" message="Try again later or choose another shop." /> : null}

        {groupByCategory(products).map((g) => (
          <View key={g.category} style={{ gap: space.sm }}>
            <Text style={[type.footnote, { color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5 }]} accessibilityRole="header">
              {CATEGORY_TITLE[g.category]}
            </Text>
            {chunk(g.products, 2).map((row) => (
              <View key={row.map((p) => p.id).join()} style={styles.row}>
                {row.map((p) => (
                  <ServiceCard key={p.id} product={p} selected={selected.includes(p.id)} onPress={() => toggle(p)} />
                ))}
                {row.length === 1 ? <View style={{ flex: 1 }} /> : null}
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
      <SafeAreaView edges={['bottom']} style={[styles.bottom, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
        {mode.kind === 'none' ? <Text style={[type.footnote, { color: colors.textTertiary, textAlign: 'center' }]}>{mode.reason}</Text> : null}
        <Button
          title={mode.kind === 'photo' ? 'Choose photos' : 'Choose files'}
          icon={mode.kind === 'photo' ? { ios: 'photo.on.rectangle', android: 'photo_library' } : { ios: 'doc.badge.plus', android: 'upload_file' }}
          disabled={mode.kind === 'none'}
          onPress={next}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.sm },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  row: { flexDirection: 'row', gap: space.md },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
