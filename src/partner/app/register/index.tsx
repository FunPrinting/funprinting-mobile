import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import { hasErrors, validateShopDetails, type FieldErrors, type ShopDetailsInput } from '@/partner/lib/onboarding';
import { cancelOnboarding, onboardingStore, saveShopStep, showInvitations } from '@/partner/lib/onboardingClient';
import { Body, Button, Card, Field, Screen, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';

/** Step 1: shop name, owner (prefilled from the sign-in name) and phone. */
export default function ShopDetailsStep() {
  const { ticket, shop, invites } = useStore(onboardingStore);
  const [shopName, setShopName] = useState(shop?.shopName ?? '');
  const [ownerName, setOwnerName] = useState(shop?.ownerName ?? ticket?.name ?? '');
  const [phone, setPhone] = useState(shop?.phone ?? '');
  const [errors, setErrors] = useState<FieldErrors<keyof ShopDetailsInput>>({});

  const next = () => {
    const v = { shopName, ownerName, phone };
    const e = validateShopDetails(v);
    setErrors(e);
    if (hasErrors(e)) return;
    saveShopStep(v);
    router.push('/register/location');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <Body>
          {ticket?.email ? `Signed in as ${ticket.email}. ` : ''}Tell us about your print shop. FunPrinting checks new shops before they take orders.
        </Body>
        <Section title="Step 1 of 3 · Shop">
          <Card>
            <Field label="Shop name" value={shopName} onChangeText={setShopName} placeholder="Sharma Xerox & Prints" autoCapitalize="words" maxLength={80} returnKeyType="next" />
            <FieldError message={errors.shopName} />
            <Field label="Owner’s name" value={ownerName} onChangeText={setOwnerName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={80} returnKeyType="next" />
            <FieldError message={errors.ownerName} />
            <Field
              label="Mobile number"
              value={phone}
              onChangeText={setPhone}
              placeholder="98765 43210"
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              maxLength={16}
              hint="Customers and FunPrinting call this number about orders."
              returnKeyType="done"
              onSubmitEditing={next}
            />
            <FieldError message={errors.phone} />
          </Card>
        </Section>
        <Button title="Next" onPress={next} />
        {invites.length ? <Button title="Back to invitations" variant="plain" onPress={showInvitations} /> : null}
        <Button title="Cancel" variant="plain" onPress={() => cancelOnboarding()} />
      </Screen>
    </KeyboardAvoidingView>
  );
}
