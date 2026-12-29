/**
 * Checkout home delivery: optional map pin for the address. Search runs when the customer submits
 * (GET /api/geo/geocode); tapping or dragging the pin looks up the address there
 * (GET /api/geo/reverse-geocode) and offers to fill the fields. Without a working map, search
 * still sets the pin and the typed address is enough.
 */
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ErrorBanner } from '@/customer/components/controls';
import { Body, Button, Card, Field, Icon, Row } from '@/shared/components/ui';
import { addressAt, searchAddress } from '@/customer/lib/data';
import { errorMessage } from '@/customer/lib/errors';
import { DEFAULT_CENTER, type GeoResult, type LatLng } from '@/customer/lib/geo';
import { space, type, useTheme } from '@/shared/theme';
import { BaseMap } from './BaseMap';

const round = (p: LatLng): LatLng => ({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });

export function AddressPinPicker({ value, near, onChange, onAddress }: { value?: LatLng; near?: LatLng; onChange: (pin: LatLng | undefined) => void; onAddress: (r: GeoResult) => void }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<GeoResult[]>();
  const [error, setError] = useState<string>();
  const [mapFailed, setMapFailed] = useState(false);
  const [here, setHere] = useState<{ loading: boolean; result?: GeoResult | null; for?: string }>({ loading: false });
  const cameraRef = useRef<CameraRef | null>(null);
  const lookup = useRef(0);

  const moveTo = (p: LatLng) => cameraRef.current?.easeTo({ center: [p.lng, p.lat], zoom: 16.5, duration: 350 });

  const search = async () => {
    const q = query.trim();
    if (q.length < 3) {
      setError('Type at least 3 letters of the address.');
      return;
    }
    setSearching(true);
    setError(undefined);
    try {
      const list = await searchAddress(q);
      setResults(list);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSearching(false);
    }
  };

  const choose = (r: GeoResult) => {
    const p = round(r);
    onChange(p);
    onAddress(r);
    setResults(undefined);
    setHere({ loading: false, result: r, for: `${p.lat},${p.lng}` });
    moveTo(p);
  };

  const placePin = async (raw: LatLng) => {
    const p = round(raw);
    onChange(p);
    const key = `${p.lat},${p.lng}`;
    const n = ++lookup.current;
    setHere({ loading: true, for: key });
    try {
      const r = await addressAt(p);
      if (n === lookup.current) setHere({ loading: false, result: r, for: key });
    } catch {
      if (n === lookup.current) setHere({ loading: false, result: null, for: key });
    }
  };

  if (!open) {
    return (
      <Card style={{ paddingVertical: space.xs }}>
        <Row
          first
          title={value ? 'Delivery pin set' : 'Set the delivery pin on a map'}
          subtitle={value ? 'Tap to change it' : 'Optional. Helps the shop or courier find you.'}
          icon={{ ios: value ? 'mappin.circle.fill' : 'mappin.and.ellipse', android: value ? 'where_to_vote' : 'add_location_alt' }}
          onPress={() => setOpen(true)}
        />
      </Card>
    );
  }

  const center = value ?? near ?? DEFAULT_CENTER;
  return (
    <Card>
      <Text style={[type.headline, { color: colors.text }]}>Delivery pin (optional)</Text>
      <Field
        label="Search for your address"
        value={query}
        onChangeText={setQuery}
        placeholder="Street, area or landmark"
        returnKeyType="search"
        onSubmitEditing={search}
        autoCorrect={false}
        maxLength={200}
      />
      <Button title="Search" variant="secondary" loading={searching} disabled={!query.trim()} onPress={search} icon={{ ios: 'magnifyingglass', android: 'search' }} />
      {error ? <ErrorBanner message={error} /> : null}
      {results && results.length === 0 ? <Body tone="tertiary">No places found. Try another spelling, or place the pin on the map.</Body> : null}
      {results && results.length > 0 ? (
        <View style={[styles.results, { borderColor: colors.border }]}>
          {results.map((r, i) => (
            <Row key={`${r.lat},${r.lng},${i}`} first={i === 0} title={r.label} icon={{ ios: 'mappin', android: 'place' }} onPress={() => choose(r)} />
          ))}
        </View>
      ) : null}
      {mapFailed ? (
        <Body tone="tertiary">The map could not load. Search above to set the pin, or just type your address below.</Body>
      ) : (
        <>
          <BaseMap
            height={260}
            fallback={null}
            onFail={() => setMapFailed(true)}
            onPress={placePin}
            accessibilityLabel="Map. Tap the map or drag the pin to mark where to deliver."
            camera={(M) => <M.Camera ref={cameraRef} initialViewState={{ center: [center.lng, center.lat], zoom: value || near ? 16 : 4 }} minZoom={3} maxZoom={19} />}
          >
            {(M) =>
              value ? (
                <M.ViewAnnotation
                  id="delivery-pin"
                  lngLat={[value.lng, value.lat]}
                  anchor="bottom"
                  draggable
                  onDragEnd={(e) => {
                    const ll = e.nativeEvent?.lngLat;
                    if (Array.isArray(ll) && ll.length === 2) placePin({ lat: ll[1], lng: ll[0] });
                  }}
                >
                  <View style={[styles.pin, { backgroundColor: colors.danger }]}>
                    <Icon name={{ ios: 'house.fill', android: 'home' }} size={18} color="#FFFFFF" />
                  </View>
                </M.ViewAnnotation>
              ) : null
            }
          </BaseMap>
          <Body tone="tertiary">{value ? 'Drag the pin or tap the map to move it.' : 'Tap the map where we should deliver.'}</Body>
        </>
      )}
      {value && here.loading ? <Body tone="tertiary">Looking up the address at the pin…</Body> : null}
      {value && !here.loading && here.result && here.for === `${value.lat},${value.lng}` ? (
        <View style={{ gap: space.xs }}>
          <Body>At the pin: {here.result.label}</Body>
          <Button title="Use this address" variant="plain" onPress={() => here.result && onAddress(here.result)} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} />
        </View>
      ) : null}
      <View style={styles.actions}>
        {value ? (
          <Button
            title="Remove pin"
            variant="plain"
            onPress={() => {
              onChange(undefined);
              setHere({ loading: false });
            }}
            style={{ paddingHorizontal: 0 }}
          />
        ) : (
          <View />
        )}
        <Button title="Done" variant="plain" onPress={() => setOpen(false)} style={{ paddingHorizontal: 0 }} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  results: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  pin: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFFFFF' },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
