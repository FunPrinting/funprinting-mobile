/**
 * Home "Shops near you" map: a pin per shop and the customer's position. Tapping a pin shows a card
 * with the shop's name, distance, lowest price and "Open shop".
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Icon } from '@/shared/components/ui';
import { boundsOf, DEFAULT_CENTER, type LatLng, type ShopMarker } from '@/customer/lib/geo';
import { radius, space, type, useTheme } from '@/shared/theme';
import { BaseMap } from './BaseMap';

export function ShopPin({ selected }: { selected?: boolean }) {
  const { colors } = useTheme();
  const size = selected ? 38 : 32;
  return (
    <View style={[styles.pin, { width: size, height: size, borderRadius: size / 2, backgroundColor: selected ? colors.primary : colors.surface, borderColor: colors.primary }]}>
      <Icon name={{ ios: 'printer.fill', android: 'print' }} size={selected ? 18 : 16} color={selected ? colors.onPrimary : colors.primary} />
    </View>
  );
}

export function UserDot() {
  return (
    <View style={styles.halo}>
      <View style={styles.dot} />
    </View>
  );
}

export function ShopsMap({ shops, user, onOpen, onFail, fallback, height = 380 }: { shops: ShopMarker[]; user?: LatLng; onOpen: (code: string) => void; onFail: () => void; fallback: ReactNode; height?: number }) {
  const { colors } = useTheme();
  const [selectedId, setSelectedId] = useState<string>();
  const selected = shops.find((s) => s.id === selectedId);
  // Android: a marker tap also reaches the map's onPress (maplibre-react-native #1618); ignore that one
  const markerPressAt = useRef(0);

  const points = useMemo(() => [...shops.map((s) => ({ lat: s.lat, lng: s.lng })), ...(user ? [user] : [])], [shops, user]);
  const bounds = boundsOf(points);
  const center = points[0] ?? DEFAULT_CENTER;

  return (
    <View style={{ gap: space.sm }}>
      <BaseMap
        height={height}
        fallback={fallback}
        onFail={onFail}
        accessibilityLabel={`Map of ${shops.length} print shop${shops.length === 1 ? '' : 's'} near you. Tap a shop pin for details.`}
        onPress={() => {
          if (Date.now() - markerPressAt.current > 400) setSelectedId(undefined);
        }}
        camera={(M) => (
          <M.Camera
            initialViewState={bounds ? { bounds, padding: { top: 48, right: 48, bottom: 48, left: 48 } } : { center: [center.lng, center.lat], zoom: points.length ? 14 : 4 }}
            minZoom={3}
            maxZoom={18}
          />
        )}
      >
        {(M) => (
          <>
            {user ? (
              <M.Marker id="me" lngLat={[user.lng, user.lat]} anchor="center">
                <UserDot />
              </M.Marker>
            ) : null}
            {shops.map((s) => (
              <M.Marker
                key={s.id}
                id={`shop-${s.id}`}
                lngLat={[s.lng, s.lat]}
                anchor="center"
                onPress={() => {
                  markerPressAt.current = Date.now();
                  setSelectedId(s.id);
                }}
              >
                <ShopPin selected={s.id === selectedId} />
              </M.Marker>
            ))}
          </>
        )}
      </BaseMap>
      {selected ? (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]} accessibilityLiveRegion="polite">
          <Text style={[type.headline, { color: colors.text }]} numberOfLines={2}>
            {selected.name}
          </Text>
          {selected.address ? (
            <Text style={[type.footnote, { color: colors.textTertiary }]} numberOfLines={2}>
              {selected.address}
            </Text>
          ) : null}
          <Text style={[type.subhead, { color: colors.textSecondary }]}>{[selected.distance, selected.price].filter(Boolean).join(' · ') || ' '}</Text>
          <Button title="Open shop" onPress={() => onOpen(selected.code)} icon={{ ios: 'storefront', android: 'storefront' }} />
        </View>
      ) : (
        <Text style={[type.footnote, { color: colors.textTertiary }]}>Tap a pin to see the shop.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pin: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 3 },
  halo: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(37, 99, 235, 0.22)', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#2563EB', borderWidth: 2, borderColor: '#FFFFFF' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.sm },
});
