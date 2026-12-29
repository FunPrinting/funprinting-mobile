import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { Button, Card, Pill, Section } from '@/shared/components/ui';
import { shopAddressLine, type PosterSize, type Shop } from '@/partner/lib/partnerApi';
import { partnerApi, printShopPoster } from '@/partner/lib/partnerClient';
import { space, type, useTheme } from '@/shared/theme';

/**
 * The partner's shops with their code, a printable QR poster (customers scan it to
 * order from that shop) and the shop link to share.
 */
export function ShopQrSection() {
  const { colors } = useTheme();
  const [shops, setShops] = useState<Shop[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      partnerApi.listShops().then((r) => {
        if (live && r.ok) setShops(r.shops);
      });
      return () => {
        live = false;
      };
    }, [])
  );

  const poster = async (shop: Shop, size: PosterSize) => {
    setBusy(shop._id);
    try {
      await printShopPoster(shop, size);
    } catch (err) {
      Alert.alert('Could not open the poster', err instanceof Error && err.message !== 'Network request failed' ? err.message : 'Check your internet connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const choosePoster = (shop: Shop) =>
    Alert.alert('QR poster', 'Print it, or save it as a PDF from the print screen.', [
      { text: 'A4', onPress: () => void poster(shop, 'a4') },
      { text: 'A5', onPress: () => void poster(shop, 'a5') },
      { text: 'Cancel', style: 'cancel' },
    ]);

  const share = (shop: Shop) => {
    if (!shop.qrUrl) return;
    Share.share({ message: `Order prints from ${shop.name}: ${shop.qrUrl}`, url: shop.qrUrl }).catch(() => undefined);
  };

  if (!shops.length) return null;
  return (
    <Section title={shops.length > 1 ? 'Your shops' : 'Your shop'} footer="Put the QR poster up at your counter. Customers scan it to order from that shop.">
      {shops.map((shop) => (
        <Card key={shop._id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
            <Text style={[type.headline, { color: colors.text, flexShrink: 1 }]}>{shop.name}</Text>
            {shop.code ? <Pill label={shop.code} tone="info" /> : null}
            {shop.isActive === false ? <Pill label="Inactive" tone="neutral" /> : null}
          </View>
          {shopAddressLine(shop.address) ? <Text style={[type.footnote, { color: colors.textTertiary }]}>{shopAddressLine(shop.address)}</Text> : null}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title="QR poster" icon={{ ios: 'qrcode', android: 'qr_code' }} onPress={() => choosePoster(shop)} loading={busy === shop._id} style={{ flex: 1 }} />
            {shop.qrUrl ? <Button title="Share link" variant="secondary" icon={{ ios: 'square.and.arrow.up', android: 'share' }} onPress={() => share(shop)} style={{ flex: 1 }} /> : null}
          </View>
        </Card>
      ))}
    </Section>
  );
}
