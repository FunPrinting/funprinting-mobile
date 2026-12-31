import { useState } from 'react';
import { View } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import { canManage, checkShopName, SHOP_NAME_MAX } from '@/partner/lib/team';
import { profileStore, renameShop } from '@/partner/lib/teamClient';
import { Body, Button, Card, Field, Row, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space } from '@/shared/theme';
/** Settings → Shop name: the owner renames the shop (POST /api/partner/profile { businessName }); members see it. */
export function ShopNameSection({ onRenamed }: { onRenamed?: () => void }) {
  const { loaded, role, businessName } = useStore(profileStore);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!loaded || !businessName) return null;
  const owner = canManage(role);
  const start = () => {
    setName(businessName);
    setError(undefined);
    setEditing(true);
  };
  const save = async () => {
    const check = checkShopName(name);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    if (check.name === businessName) {
      setEditing(false);
      return;
    }
    setBusy(true);
    const r = await renameShop(check.name);
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setEditing(false);
    onRenamed?.();
  };
  return (
    <Section title="Shop name" footer={owner ? 'Customers see this name in the app, on your QR poster and on their receipts.' : 'Only the owner can rename the shop.'}>
      <Card>
        {editing ? (
          <View style={{ gap: space.sm }}>
            <Field
              label="Shop name"
              value={name}
              onChangeText={(v) => {
                setName(v);
                setError(undefined);
              }}
              maxLength={SHOP_NAME_MAX + 20}
              autoCapitalize="words"
              autoFocus
              editable={!busy}
              hint={`2 to ${SHOP_NAME_MAX} characters`}
            />
            <FieldError message={error} />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button variant="secondary" title="Cancel" onPress={() => setEditing(false)} disabled={busy} style={{ flex: 1 }} />
              <Button title="Save" onPress={save} loading={busy} style={{ flex: 1 }} />
            </View>
          </View>
        ) : owner ? (
          <Row first title={businessName} value="Rename" onPress={start} accessibilityLabel={`Shop name ${businessName}. Rename`} />
        ) : (
          <Body tone="primary">{businessName}</Body>
        )}
      </Card>
    </Section>
  );
}
