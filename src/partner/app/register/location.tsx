import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import { MapPickerModal, type MapPoint } from '@/partner/components/MapPickerModal';
import {
  addressFromGeo,
  buildRegisterBody,
  cleanPincode,
  hasErrors,
  validateAddress,
  type AddressInput,
  type FieldErrors,
} from '@/partner/lib/onboarding';
import { cancelOnboarding, onboardingStore, publicGet, registerShop } from '@/partner/lib/onboardingClient';
import { Banner, Body, Button, Card, Field, Screen, Section } from '@/shared/components/ui';
import { makeGeoApi } from '@/shared/maps/geocode';
import { useStore } from '@/shared/store';
import { space } from '@/shared/theme';

const EMPTY: AddressInput = { line1: '', line2: '', city: '', state: '', pincode: '' };

/** Step 2: pin on the map or current location (prefills the address), the address, then register. */
export default function LocationStep() {
  const { shop } = useStore(onboardingStore);
  const geo = useMemo(() => makeGeoApi(publicGet), []);
  const [address, setAddress] = useState<AddressInput>(EMPTY);
  const [point, setPoint] = useState<MapPoint | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<keyof AddressInput>>({});
  const [formError, setFormError] = useState<string>();

  const set = (k: keyof AddressInput) => (v: string) => setAddress((a) => ({ ...a, [k]: k === 'pincode' ? cleanPincode(v) : v }));

  /** Pin placed: keep it and fill the address fields the geocoder knows. */
  const placed = async (p: MapPoint) => {
    setPoint(p);
    const r = await geo.reverse(p.latitude, p.longitude);
    if (r) setAddress((a) => ({ ...a, ...addressFromGeo(r.address) }));
  };

  const useCurrentLocation = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location permission needed', 'Allow location access, or place the pin on the map, or type the address.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await placed({ latitude: Number(pos.coords.latitude.toFixed(6)), longitude: Number(pos.coords.longitude.toFixed(6)) });
    } catch {
      Alert.alert('Could not get your location', 'Place the pin on the map, or type the address.');
    } finally {
      setLocating(false);
    }
  };

  const submit = async () => {
    setFormError(undefined);
    if (!shop) {
      router.back();
      return;
    }
    const e = validateAddress(address);
    setErrors(e);
    if (hasErrors(e)) return;
    setBusy(true);
    try {
      const r = await registerShop(buildRegisterBody(shop, address, point ? { lat: point.latitude, lng: point.longitude } : null));
      switch (r.kind) {
        case 'ok':
          router.replace('/register/payout');
          return;
        case 'token_expired':
        case 'already_partner':
          cancelOnboarding(r.message);
          return;
        case 'invalid':
          if (r.field && r.field in EMPTY) setErrors({ [r.field]: r.message });
          else if (r.field && ['shopName', 'ownerName', 'phone'].includes(r.field)) {
            setFormError(`${r.message} Go back to change it.`);
          } else setFormError(r.message);
          return;
        default:
          setFormError(r.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <Section title="Step 2 of 3 · Where is your shop?" footer="Customers see the pin on the map. It fills the address below; check it before you continue.">
          <Card>
            <Body tone={point ? 'primary' : 'tertiary'}>{point ? `Pin: ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : 'No pin yet (optional)'}</Body>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <Button variant="secondary" title={point ? 'Move pin' : 'Place on map'} icon={{ ios: 'map', android: 'map' }} onPress={() => setMapOpen(true)} disabled={busy} />
              </View>
              <View style={{ flex: 1 }}>
                <Button variant="secondary" title="Use my location" icon={{ ios: 'location.fill', android: 'my_location' }} onPress={useCurrentLocation} loading={locating} disabled={busy} />
              </View>
            </View>
          </Card>
        </Section>
        <Section title="Address">
          <Card>
            <Field label="Shop number, building, street" value={address.line1} onChangeText={set('line1')} autoComplete="street-address" textContentType="fullStreetAddress" maxLength={200} />
            <FieldError message={errors.line1} />
            <Field label="Area or landmark (optional)" value={address.line2} onChangeText={set('line2')} maxLength={200} />
            <FieldError message={errors.line2} />
            <Field label="City" value={address.city} onChangeText={set('city')} autoCapitalize="words" textContentType="addressCity" maxLength={80} />
            <FieldError message={errors.city} />
            <Field label="State" value={address.state} onChangeText={set('state')} autoCapitalize="words" textContentType="addressState" maxLength={80} />
            <FieldError message={errors.state} />
            <Field label="Pincode" value={address.pincode} onChangeText={set('pincode')} keyboardType="number-pad" maxLength={6} autoComplete="postal-code" textContentType="postalCode" />
            <FieldError message={errors.pincode} />
          </Card>
        </Section>
        {formError ? <Banner tone="danger" title="Could not register" message={formError} /> : null}
        <Button title="Register shop" onPress={submit} loading={busy} />
        <Button title="Cancel" variant="plain" onPress={() => cancelOnboarding()} disabled={busy} />
      </Screen>
      <MapPickerModal
        visible={mapOpen}
        title="Shop location"
        initialPoint={point ?? { latitude: 0, longitude: 0 }}
        geoCall={publicGet}
        onClose={() => setMapOpen(false)}
        onConfirm={(p) => {
          setMapOpen(false);
          void placed(p);
        }}
      />
    </KeyboardAvoidingView>
  );
}
