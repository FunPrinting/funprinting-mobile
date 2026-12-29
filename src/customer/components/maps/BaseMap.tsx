/**
 * MapLibre map (same library as CampusFleet: @maplibre/maplibre-react-native 11) with OpenFreeMap
 * tiles, "liberty" in light mode and "dark" in dark mode. No Google Maps SDK, no API key.
 *
 * When the native map is missing (Expo Go, an old build), crashes while rendering, or cannot load
 * its style (offline), `fallback` is shown instead, so every screen keeps working with its list
 * view or typed address. OpenStreetMap attribution stays visible on the map.
 */
import * as WebBrowser from 'expo-web-browser';
import { Component, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { MAP_ATTRIBUTION, MAP_ATTRIBUTION_URL, MAP_STYLE, type LatLng } from '@/customer/lib/geo';
import { radius, useTheme } from '@/shared/theme';

export type MapLibreModule = typeof import('@maplibre/maplibre-react-native');

let cached: MapLibreModule | null | undefined;

/** The MapLibre module, or null when this build has no native map (its import throws then). */
export function getMapLibre(): MapLibreModule | null {
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require('@maplibre/maplibre-react-native') as MapLibreModule;
    } catch {
      cached = null;
    }
  }
  return cached;
}

export function useMapStyleUrl(): string {
  return useTheme().dark ? MAP_STYLE.dark : MAP_STYLE.light;
}

class MapErrorBoundary extends Component<{ fallback: ReactNode; onError: () => void; children: ReactNode }, { failed: boolean }> {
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

export type MapPressHandler = (at: LatLng) => void;

export function BaseMap({
  style,
  height,
  fallback,
  onFail,
  onPress,
  accessibilityLabel,
  children,
  camera,
}: {
  style?: StyleProp<ViewStyle>;
  height?: number;
  /** Shown instead of the map when it cannot work. */
  fallback: ReactNode;
  onFail?: () => void;
  onPress?: MapPressHandler;
  accessibilityLabel: string;
  /** Map layers and markers, given the loaded MapLibre module. */
  children?: (M: MapLibreModule) => ReactNode;
  camera: (M: MapLibreModule) => ReactNode;
}) {
  const { colors } = useTheme();
  const mapStyle = useMapStyleUrl();
  const M = getMapLibre();
  const [failed, setFailed] = useState(M === null);
  const fail = () => {
    setFailed(true);
    onFail?.();
  };
  if (failed || !M) return <>{fallback}</>;
  return (
    <View style={[styles.wrap, { borderColor: colors.border, backgroundColor: colors.surfaceMuted }, height ? { height } : null, style]} accessibilityLabel={accessibilityLabel}>
      <MapErrorBoundary fallback={fallback} onError={() => onFail?.()}>
        <M.Map
          style={StyleSheet.absoluteFill}
          mapStyle={mapStyle}
          attribution
          attributionPosition={{ bottom: 6, left: 6 }}
          logo={false}
          compass={false}
          onDidFailLoadingMap={fail}
          onPress={
            onPress
              ? (e) => {
                  const ll = e.nativeEvent?.lngLat;
                  if (Array.isArray(ll) && ll.length === 2) onPress({ lat: ll[1], lng: ll[0] });
                }
              : undefined
          }
        >
          {camera(M)}
          {children?.(M)}
        </M.Map>
        <Pressable
          onPress={() => WebBrowser.openBrowserAsync(MAP_ATTRIBUTION_URL).catch(() => undefined)}
          accessibilityRole="link"
          accessibilityLabel="Map data from OpenStreetMap contributors, tiles from OpenFreeMap"
          style={[styles.attribution, { backgroundColor: colors.surface }]}
        >
          <Text style={[styles.attributionText, { color: colors.textSecondary }]} numberOfLines={1}>
            {MAP_ATTRIBUTION}
          </Text>
        </Pressable>
      </MapErrorBoundary>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  attribution: { position: 'absolute', right: 0, bottom: 0, paddingHorizontal: 6, paddingVertical: 2, borderTopLeftRadius: 6, opacity: 0.9, maxWidth: '80%' },
  attributionText: { fontSize: 10 },
});
