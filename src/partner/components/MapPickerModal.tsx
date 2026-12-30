/**
 * Full-screen map for placing the shop or a pickup point: tap the map or drag the pin, search an
 * address, or use the phone's location. Native MapLibre with the OpenFreeMap "liberty" style (its
 * "dark" style in dark mode). Address search and the address under the pin come from the web API
 * (geocode.ts), so the app never calls a geocoder directly.
 *
 * If the native map can't load (old app build without MapLibre, style download failed, render
 * error), the map area becomes latitude / longitude fields; search and GPS still work.
 */
import * as Location from 'expo-location';
import React, { Component, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, Body, Button, Field, Icon } from '@/shared/components/ui';
import { makeGeoApi, type GeoResult } from '@/shared/maps/geocode';
import { api } from '@/partner/lib/session';
import type { ApiCall } from '@/shared/api';
import { radius, space, TOUCH, type, useTheme } from '@/shared/theme';

type MapLibreModule = typeof import('@maplibre/maplibre-react-native');
type CameraRef = import('@maplibre/maplibre-react-native').CameraRef;

// Loaded defensively: an app binary built before MapLibre was added has no native map.
let MapLibre: MapLibreModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MapLibre = require('@maplibre/maplibre-react-native') as MapLibreModule;
} catch {
  MapLibre = null;
}

export type MapPoint = { latitude: number; longitude: number };

export const MAP_STYLES = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;
const ATTRIBUTION = '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';
const FALLBACK_CENTER: MapPoint = { latitude: 28.6139, longitude: 77.209 };


const validPoint = (p: MapPoint | undefined): p is MapPoint =>
  !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180 && !(p.latitude === 0 && p.longitude === 0);
const round6 = (p: MapPoint): MapPoint => ({ latitude: Number(p.latitude.toFixed(6)), longitude: Number(p.longitude.toFixed(6)) });

class MapBoundary extends Component<{ fallback: React.ReactNode; children: React.ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

type ModalProps = {
  visible: boolean;
  title: string;
  initialPoint: MapPoint;
  shopPin?: MapPoint;
  onConfirm: (point: MapPoint) => void;
  onClose: () => void;
  /** How geocoder requests are sent; default the partner session. Registration passes an unauthenticated call. */
  geoCall?: ApiCall;
};

export function MapPickerModal(props: ModalProps) {
  if (!props.visible) return null;
  return <MapPickerContent {...props} />;
}

function MapPickerContent({ title, initialPoint, shopPin, onConfirm, onClose, geoCall }: Omit<ModalProps, 'visible'>) {
  const { colors, dark } = useTheme();
  const geo = useMemo(() => makeGeoApi(geoCall ?? api), [geoCall]);
  const cameraRef = useRef<CameraRef | null>(null);
  const [start] = useState<MapPoint>(() => (validPoint(initialPoint) ? initialPoint : FALLBACK_CENTER));
  const [pin, setPin] = useState<MapPoint>(start);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<GeoResult[]>([]);
  const [searchError, setSearchError] = useState<string>();
  const [locating, setLocating] = useState(false);
  const [mapFailed, setMapFailed] = useState(!MapLibre);
  const [address, setAddress] = useState<string>();

  // Address under the pin, for the latest pin only
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      geo.reverse(pin.latitude, pin.longitude).then((r) => {
        if (live) setAddress(r?.label);
      });
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [pin, geo]);

  const placePin = (next: MapPoint) => setPin(round6(next));

  const moveMap = (next: MapPoint, zoom = 16) => {
    placePin(next);
    cameraRef.current?.easeTo({ center: [next.longitude, next.latitude], zoom, duration: 400 });
  };

  const searchPlace = async () => {
    if (!query.trim() || searching) return;
    setSearching(true);
    setSearchError(undefined);
    setResults([]);
    try {
      const r = await geo.search(query);
      if (!r.ok) return setSearchError(r.error);
      if (!r.results.length) return setSearchError('No place found. Try a nearby landmark, street or city name.');
      if (r.results.length === 1) moveMap({ latitude: r.results[0].lat, longitude: r.results[0].lng });
      else setResults(r.results.slice(0, 5));
    } finally {
      setSearching(false);
    }
  };

  const chooseResult = (r: GeoResult) => {
    setResults([]);
    moveMap({ latitude: r.lat, longitude: r.lng });
  };

  const useCurrentGps = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location permission needed', 'Allow location access, or tap the map to place the pin.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      moveMap({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }, 17);
    } catch {
      Alert.alert('Could not get your location', 'Tap the map or search for your place.');
    } finally {
      setLocating(false);
    }
  };

  const fallbackView = <ManualCoords pin={pin} onChange={setPin} />;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: space.md,
            paddingVertical: space.sm,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
          }}
        >
          <Button variant="plain" title="Cancel" onPress={onClose} style={{ minHeight: 36, paddingHorizontal: 4 }} />
          <Text style={[type.headline, { color: colors.text, flex: 1, textAlign: 'center' }]} numberOfLines={1}>
            {title}
          </Text>
          <Button variant="plain" title="Use pin" onPress={() => onConfirm(pin)} style={{ minHeight: 36, paddingHorizontal: 4 }} />
        </View>

        <View style={{ padding: space.sm, gap: space.xs, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void searchPlace()}
              returnKeyType="search"
              placeholder="Search address or landmark"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Search address or landmark"
              style={{
                flex: 1,
                minHeight: TOUCH - 6,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surfaceMuted,
                color: colors.text,
                paddingHorizontal: space.md,
              }}
            />
            <Pressable
              onPress={() => void searchPlace()}
              disabled={searching}
              accessibilityRole="button"
              accessibilityLabel="Search"
              style={{ minHeight: TOUCH - 6, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }}
            >
              {searching ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={[type.subhead, { color: colors.onPrimary, fontWeight: '600' }]}>Search</Text>}
            </Pressable>
          </View>
          {searchError ? <Body tone="tertiary">{searchError}</Body> : null}
          {results.map((r, i) => (
            <Pressable
              key={`${r.lat},${r.lng},${i}`}
              onPress={() => chooseResult(r)}
              accessibilityRole="button"
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, opacity: pressed ? 0.6 : 1 })}
            >
              <Icon name={{ ios: 'mappin', android: 'place' }} size={16} color={colors.primary} />
              <Text style={[type.subhead, { color: colors.text, flex: 1 }]} numberOfLines={2}>
                {r.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={{ flex: 1 }}>
          {mapFailed || !MapLibre ? (
            fallbackView
          ) : (
            <MapBoundary fallback={fallbackView} onError={() => setMapFailed(true)}>
              <NativeMap
                lib={MapLibre}
                cameraRef={cameraRef}
                styleUrl={dark ? MAP_STYLES.dark : MAP_STYLES.light}
                start={start}
                pin={pin}
                shopPin={shopPin}
                pinColor={colors.danger}
                onPin={placePin}
                onFail={() => setMapFailed(true)}
              />
            </MapBoundary>
          )}
        </View>

        <View style={{ padding: space.md, gap: space.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border }}>
          <View style={{ gap: 2 }}>
            <Body tone="secondary">{address ?? `Pin: ${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`}</Body>
            <Body tone="tertiary">{mapFailed ? 'Enter the position or search above' : 'Tap the map or drag the pin'}</Body>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button variant="secondary" title={locating ? 'Locating…' : 'Use my location'} icon={{ ios: 'location.fill', android: 'my_location' }} onPress={useCurrentGps} loading={locating} />
            </View>
            {validPoint(shopPin) ? (
              <View style={{ flex: 1 }}>
                <Button variant="secondary" title="Copy shop pin" icon={{ ios: 'mappin.and.ellipse', android: 'place' }} onPress={() => moveMap(shopPin, 16)} />
              </View>
            ) : null}
          </View>
          <Button title="Confirm location" onPress={() => onConfirm(pin)} style={Platform.OS === 'android' ? { marginBottom: 4 } : undefined} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function NativeMap({
  lib,
  cameraRef,
  styleUrl,
  start,
  pin,
  shopPin,
  pinColor,
  onPin,
  onFail,
}: {
  lib: MapLibreModule;
  cameraRef: React.RefObject<CameraRef | null>;
  styleUrl: string;
  start: MapPoint;
  pin: MapPoint;
  shopPin?: MapPoint;
  pinColor: string;
  onPin: (p: MapPoint) => void;
  onFail: () => void;
}) {
  const { Map: MapView, Camera, ViewAnnotation, Marker } = lib;
  return (
    <View style={{ flex: 1 }} accessibilityLabel="Map. Tap the map or drag the pin to place it.">
      <MapView
        style={{ flex: 1 }}
        mapStyle={styleUrl}
        attribution
        attributionPosition={{ bottom: 8, left: 8 }}
        logo={false}
        onPress={(e) => {
          const [lng, lat] = e.nativeEvent.lngLat;
          onPin({ latitude: lat, longitude: lng });
        }}
        onDidFailLoadingMap={onFail}
      >
        <Camera ref={cameraRef} initialViewState={{ center: [start.longitude, start.latitude], zoom: 16 }} minZoom={3} maxZoom={19} />
        {validPoint(shopPin) ? (
          <Marker id="shop-pin" lngLat={[shopPin.longitude, shopPin.latitude]} anchor="center">
            <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 3, borderColor: '#ffffff', backgroundColor: '#18181B' }} />
          </Marker>
        ) : null}
        <ViewAnnotation
          id="pin"
          lngLat={[pin.longitude, pin.latitude]}
          anchor="bottom"
          draggable
          onDragEnd={(e) => {
            const [lng, lat] = e.nativeEvent.lngLat;
            onPin({ latitude: lat, longitude: lng });
          }}
        >
          <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#ffffff', backgroundColor: pinColor }}>
            <Icon name={{ ios: 'mappin', android: 'place' }} size={18} color="#ffffff" />
          </View>
        </ViewAnnotation>
      </MapView>
      {/* OpenFreeMap / OpenStreetMap attribution, always visible (the (i) button opens the full text) */}
      <View pointerEvents="none" style={{ position: 'absolute', right: 6, bottom: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.8)' }}>
        <Text style={{ fontSize: 10, color: '#333' }}>{ATTRIBUTION}</Text>
      </View>
    </View>
  );
}

/** Fallback when the map can't load: type the position (strings, so partial input isn't reformatted). */
function ManualCoords({ pin, onChange }: { pin: MapPoint; onChange: (p: MapPoint) => void }) {
  const [lat, setLat] = useState(() => pin.latitude.toFixed(6));
  const [lng, setLng] = useState(() => pin.longitude.toFixed(6));
  const [seen, setSeen] = useState(pin);
  // Search or GPS moved the pin: show the new position
  if (seen !== pin) {
    setSeen(pin);
    if (Number(lat) !== pin.latitude) setLat(pin.latitude.toFixed(6));
    if (Number(lng) !== pin.longitude) setLng(pin.longitude.toFixed(6));
  }
  const update = (nextLat: string, nextLng: string) => {
    const a = Number(nextLat);
    const b = Number(nextLng);
    if (nextLat.trim() && nextLng.trim() && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) {
      const next = { latitude: a, longitude: b };
      setSeen(next);
      onChange(next);
    }
  };
  return (
    <View style={{ flex: 1, padding: space.lg, gap: space.md, justifyContent: 'center' }}>
      <Banner tone="warning" title="The map can't be shown" message="Search for the address above, use your location, or enter the position below." />
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ flex: 1 }}>
          <Field
            label="Latitude"
            keyboardType="numbers-and-punctuation"
            value={lat}
            onChangeText={(v) => {
              setLat(v);
              update(v, lng);
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Field
            label="Longitude"
            keyboardType="numbers-and-punctuation"
            value={lng}
            onChangeText={(v) => {
              setLng(v);
              update(lat, v);
            }}
          />
        </View>
      </View>
    </View>
  );
}
