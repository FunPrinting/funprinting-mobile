/**
 * Order-building controls: option chips, copies stepper, upload progress, service cards,
 * and the sign-in gate for screens that need an account.
 */
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, Icon, type IconName } from '@/shared/components/ui';
import type { CatalogProduct } from '@/customer/lib/catalog';
import { formatRupees } from '@/customer/lib/checkout';
import { signIn } from '@/customer/lib/session';
import { radius, space, TOUCH, type, useTheme } from '@/shared/theme';

const tap = () => Haptics.selectionAsync().catch(() => undefined);

export function Chip({ label, selected, onPress, disabled }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primarySoft : colors.surface, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[type.subhead, { color: selected ? colors.primary : colors.text, fontWeight: selected ? '600' : '400' }]}>{label}</Text>
    </Pressable>
  );
}

export function ChipGroup<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: space.xs }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={[type.footnote, { color: colors.textSecondary }]}>{label}</Text>
      <View style={styles.chips}>
        {options.map((o) => (
          <Chip key={String(o.value)} label={o.label} selected={o.value === value} disabled={o.disabled} onPress={() => onChange(o.value)} />
        ))}
      </View>
    </View>
  );
}

export function Stepper({ label, value, min = 1, max = 100, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (v: number) => void }) {
  const { colors } = useTheme();
  const btn = (delta: number, icon: IconName, a11y: string) => {
    const disabled = value + delta < min || value + delta > max;
    return (
      <Pressable
        onPress={() => {
          tap();
          onChange(Math.min(max, Math.max(min, value + delta)));
        }}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        style={({ pressed }) => [styles.stepBtn, { borderColor: colors.border, backgroundColor: colors.surface, opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
      >
        <Icon name={icon} size={18} color={colors.primary} />
      </Pressable>
    );
  };
  return (
    <View style={styles.stepRow}>
      <Text style={[type.body, { color: colors.text, flex: 1 }]}>{label}</Text>
      <View
        style={styles.stepper}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'increment') onChange(Math.min(max, value + 1));
          if (e.nativeEvent.actionName === 'decrement') onChange(Math.max(min, value - 1));
        }}
      >
        {btn(-1, { ios: 'minus', android: 'remove' }, `Fewer ${label.toLowerCase()}`)}
        <Text style={[type.headline, { color: colors.text, minWidth: 36, textAlign: 'center' }]}>{value}</Text>
        {btn(1, { ios: 'plus', android: 'add' }, `More ${label.toLowerCase()}`)}
      </View>
    </View>
  );
}

export function ProgressBar({ value, tone = 'primary' }: { value: number; tone?: 'primary' | 'danger' }) {
  const { colors } = useTheme();
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: tone === 'danger' ? colors.danger : colors.primary, borderRadius: radius.pill }} />
    </View>
  );
}

const PRODUCT_ICONS: Record<string, IconName> = {
  FileText: { ios: 'doc.text', android: 'description' },
  Printer: { ios: 'printer', android: 'print' },
  ScrollText: { ios: 'scroll', android: 'receipt_long' },
  BookOpen: { ios: 'book', android: 'menu_book' },
  Book: { ios: 'book.closed', android: 'book' },
  Paperclip: { ios: 'paperclip', android: 'attach_file' },
  Layers: { ios: 'square.3.layers.3d', android: 'layers' },
  FolderOpen: { ios: 'folder', android: 'folder_open' },
  SquareUser: { ios: 'person.crop.square', android: 'account_box' },
  IdCard: { ios: 'person.text.rectangle', android: 'badge' },
  Images: { ios: 'photo.on.rectangle', android: 'photo_library' },
};

export const productIcon = (icon: string): IconName => PRODUCT_ICONS[icon] ?? { ios: 'square.grid.2x2', android: 'apps' };

const UNIT: Record<string, string> = { page: 'page', book: 'book', sheet: 'sheet', item: 'item' };

export function ServiceCard({ product, selected, onPress }: { product: CatalogProduct; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const price = `from ${formatRupees(product.fromPrice)}/${UNIT[product.unit] ?? product.unit}`;
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${product.label}, ${price}`}
      accessibilityHint={product.description}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: selected ? colors.primarySoft : colors.surface, borderColor: selected ? colors.primary : colors.border, opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <View style={styles.cardTop}>
        <View style={[styles.cardIcon, { backgroundColor: selected ? colors.surface : colors.primarySoft }]}>
          <Icon name={productIcon(product.icon)} size={22} color={colors.primary} />
        </View>
        <View style={[styles.check, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : 'transparent' }]}>
          {selected ? <Icon name={{ ios: 'checkmark', android: 'check' }} size={12} color={colors.onPrimary} /> : null}
        </View>
      </View>
      <Text style={[type.headline, { color: colors.text }]} numberOfLines={2}>
        {product.label}
      </Text>
      <Text style={[type.footnote, { color: colors.textTertiary }]}>{price}</Text>
    </Pressable>
  );
}

/** Shown instead of a screen's content when it needs a signed-in customer. */
export function SignInGate({ reason }: { reason: string }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Card>
      <Icon name={{ ios: 'person.crop.circle', android: 'account_circle' }} size={32} color={colors.primary} />
      <Text style={[type.headline, { color: colors.text }]}>Sign in to continue</Text>
      <Text style={[type.subhead, { color: colors.textSecondary }]}>{reason}</Text>
      {error ? <Banner tone="danger" title="Sign-in failed" message={error} /> : null}
      <Button
        title="Sign in"
        loading={busy}
        onPress={async () => {
          setBusy(true);
          setError(undefined);
          const r = await signIn();
          setBusy(false);
          if (!r.ok && r.error) setError(r.error);
        }}
      />
    </Card>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <Banner tone="danger" title={message} action={onRetry ? <Button title="Try again" variant="plain" onPress={onRetry} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} /> : undefined} />;
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, justifyContent: 'center' },
  stepRow: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  stepBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  track: { height: 6, borderRadius: radius.pill, overflow: 'hidden' },
  card: { flex: 1, minHeight: 132, borderRadius: radius.lg, borderWidth: 1.5, padding: space.md, gap: space.xs },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: space.xs },
  cardIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
