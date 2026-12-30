/**
 * UPI or bank payout form (registration step 3 and Settings → Payouts → Change). Sends POST /api/partner/payout and
 * keeps only the server's masked answer (payoutStore). The raw values live in this component's state only: they are
 * never logged or stored, autofill and keyboard learning are off for them, and they are cleared after a save and
 * when the form unmounts.
 */
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Banner, Body, Button, Card, Field, Pill } from '@/shared/components/ui';
import {
  buildPayoutBody,
  cleanAccountNumber,
  hasErrors,
  normalizeIfsc,
  payoutStatusLabel,
  validateBank,
  validateUpi,
  type FieldErrors,
  type PayoutInfo,
  type PayoutMethod,
} from '@/partner/lib/onboarding';
import { savePayout } from '@/partner/lib/onboardingClient';
import { FieldError } from '@/partner/components/FieldError';
import { radius, space, type, useTheme } from '@/shared/theme';

type FieldKey = 'vpa' | 'accountNumber' | 'confirmAccountNumber' | 'ifsc' | 'beneficiaryName';

/** Props that keep the OS and keyboard from remembering what is typed. */
const NO_MEMORY = {
  autoComplete: 'off',
  importantForAutofill: 'noExcludeDescendants',
  textContentType: 'none',
  autoCorrect: false,
  spellCheck: false,
} as const;

export function PayoutForm({
  initialName,
  submitLabel = 'Save payout details',
  onSaved,
}: {
  initialName?: string;
  submitLabel?: string;
  onSaved: (payout: PayoutInfo | null) => void;
}) {
  const { colors } = useTheme();
  const [method, setMethod] = useState<PayoutMethod>('upi');
  const [vpa, setVpa] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [beneficiaryName, setBeneficiaryName] = useState(initialName ?? '');
  const [errors, setErrors] = useState<FieldErrors<FieldKey>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const clear = () => {
    setVpa('');
    setAccountNumber('');
    setConfirmAccountNumber('');
    setIfsc('');
  };
  // Drop the typed values when the form goes away
  useEffect(() => clear, []);

  const submit = async () => {
    setFormError(undefined);
    const e: FieldErrors<FieldKey> =
      method === 'upi' ? validateUpi({ vpa, beneficiaryName }) : validateBank({ accountNumber, confirmAccountNumber, ifsc, beneficiaryName });
    setErrors(e);
    if (hasErrors(e)) return;
    setBusy(true);
    try {
      const body =
        method === 'upi'
          ? buildPayoutBody({ method: 'upi', vpa, beneficiaryName })
          : buildPayoutBody({ method: 'bank_account', accountNumber, confirmAccountNumber, ifsc, beneficiaryName });
      const r = await savePayout(body);
      if (r.ok) {
        clear();
        onSaved(r.payout);
        return;
      }
      if (r.field && ['vpa', 'accountNumber', 'confirmAccountNumber', 'ifsc', 'beneficiaryName'].includes(r.field)) setErrors({ [r.field]: r.message });
      else setFormError(r.message);
    } finally {
      setBusy(false);
    }
  };

  const tab = (m: PayoutMethod, label: string) => {
    const on = method === m;
    return (
      <Pressable
        key={m}
        onPress={() => {
          setMethod(m);
          setErrors({});
          setFormError(undefined);
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        style={{ flex: 1, minHeight: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.surface : 'transparent' }}
      >
        <Text style={[type.subhead, { color: on ? colors.text : colors.textSecondary, fontWeight: on ? '600' : '400' }]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={{ gap: space.md }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 3, borderRadius: radius.md, backgroundColor: colors.surfaceMuted, gap: 3 }}>
        {tab('upi', 'UPI')}
        {tab('bank_account', 'Bank account')}
      </View>
      {formError ? <Banner tone="danger" title="Could not save" message={formError} /> : null}
      <Card>
        {method === 'upi' ? (
          <>
            <Field
              label="UPI ID"
              value={vpa}
              onChangeText={setVpa}
              placeholder="name@okbank"
              autoCapitalize="none"
              keyboardType="email-address"
              editable={!busy}
              {...NO_MEMORY}
            />
            <FieldError message={errors.vpa} />
          </>
        ) : (
          <>
            <Field
              label="Account number"
              value={accountNumber}
              onChangeText={(v) => setAccountNumber(cleanAccountNumber(v))}
              keyboardType="number-pad"
              maxLength={18}
              editable={!busy}
              {...NO_MEMORY}
            />
            <FieldError message={errors.accountNumber} />
            <Field
              label="Confirm account number"
              value={confirmAccountNumber}
              onChangeText={(v) => setConfirmAccountNumber(cleanAccountNumber(v))}
              keyboardType="number-pad"
              maxLength={18}
              secureTextEntry
              contextMenuHidden
              hint="Type it again; pasting is turned off."
              editable={!busy}
              {...NO_MEMORY}
            />
            <FieldError message={errors.confirmAccountNumber} />
            <Field
              label="IFSC"
              value={ifsc}
              onChangeText={(v) => setIfsc(normalizeIfsc(v).slice(0, 11))}
              placeholder="HDFC0001234"
              autoCapitalize="characters"
              maxLength={11}
              editable={!busy}
              {...NO_MEMORY}
            />
            <FieldError message={errors.ifsc} />
          </>
        )}
        <Field
          label={method === 'upi' ? 'Name on the UPI account' : 'Account holder’s name'}
          value={beneficiaryName}
          onChangeText={setBeneficiaryName}
          autoCapitalize="words"
          maxLength={80}
          editable={!busy}
          autoCorrect={false}
        />
        <FieldError message={errors.beneficiaryName} />
      </Card>
      <Body tone="tertiary">
        FunPrinting sends your online-order earnings here through Razorpay. You don’t need a Razorpay account. We only keep a masked copy.
      </Body>
      <Button title={submitLabel} onPress={submit} loading={busy} />
    </View>
  );
}

/** Status chip and note for a saved payout (Settings and registration). */
export function PayoutStatus({ payout }: { payout: PayoutInfo }) {
  const { label, tone, note } = payoutStatusLabel(payout);
  return (
    <View style={{ gap: space.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body tone="primary">{payout.display}</Body>
          <Body tone="tertiary">{[payout.method === 'upi' ? 'UPI' : 'Bank account', payout.beneficiaryName].filter(Boolean).join(' · ')}</Body>
        </View>
        <Pill label={label} tone={tone} />
      </View>
      {note ? <Body tone="tertiary">{note}</Body> : null}
    </View>
  );
}
