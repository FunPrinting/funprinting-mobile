/**
 * Shop screen: a small map with the shop's pin and a "Directions" button that opens the phone's
 * maps app (geo: on Android, Apple Maps on iOS). Directions work even when the map cannot load.
 */
import { Linking, Platform, View } from 'react-native';
import { Button } from '@/shared/components/ui';
import { directionsUrl, type LatLng } from '@/customer/lib/geo';
import { space } from '@/shared/theme';
import { BaseMap } from './BaseMap';
import { ShopPin } from './ShopsMap';

export async function openDirections(to: LatLng, label?: string) {
  const { url, fallback } = directionsUrl(Platform.OS, to, label);
  try {
    await Linking.openURL(url);
  } catch {
    await Linking.openURL(fallback).catch(() => undefined);
  }
}

export function ShopLocation({ at, name }: { at: LatLng; name: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <BaseMap
        height={160}
        fallback={null}
        accessibilityLabel={`Map showing where ${name} is`}
        camera={(M) => <M.Camera initialViewState={{ center: [at.lng, at.lat], zoom: 15.5 }} minZoom={4} maxZoom={18} />}
      >
        {(M) => (
          <M.Marker id="shop" lngLat={[at.lng, at.lat]} anchor="center">
            <ShopPin selected />
          </M.Marker>
        )}
      </BaseMap>
      <Button
        title="Directions"
        variant="secondary"
        icon={{ ios: 'arrow.triangle.turn.up.right.diamond', android: 'directions' }}
        accessibilityHint={Platform.OS === 'ios' ? 'Opens Apple Maps' : 'Opens your maps app'}
        onPress={() => openDirections(at, name)}
      />
    </View>
  );
}
