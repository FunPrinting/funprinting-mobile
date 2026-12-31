import { View } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import type { FieldErrors } from '@/partner/lib/onboarding';
import { PHOTO_SERVICES, type PhotoForm, type PhotoKey } from '@/partner/lib/photoServices';
import { Card, Field, Section, SwitchRow } from '@/shared/components/ui';
import { space } from '@/shared/theme';

/** Shop tab: passport photos, ID card copy and mini prints, each with a price per sheet when on. */
export function PhotoServicesSection({
  form,
  errors,
  onChange,
}: {
  form: PhotoForm;
  errors: FieldErrors<PhotoKey>;
  onChange: (key: PhotoKey, next: { enabled: boolean; price: string }) => void;
}) {
  return (
    <Section title="Photo prints" footer="Prices are per sheet (₹). Turn on the ones you print.">
      <Card>
        {PHOTO_SERVICES.map((s, i) => {
          const value = form[s.key];
          return (
            <View key={s.key}>
              <SwitchRow first={i === 0} title={s.title} subtitle={s.subtitle} value={value.enabled} onValueChange={(enabled) => onChange(s.key, { ...value, enabled })} />
              {value.enabled ? (
                <View style={{ marginTop: space.sm, marginLeft: space.lg, gap: space.xs }}>
                  <Field
                    label="Price per sheet (₹)"
                    keyboardType="decimal-pad"
                    placeholder={s.placeholder}
                    value={value.price}
                    onChangeText={(price) => onChange(s.key, { ...value, price })}
                  />
                  <FieldError message={errors[s.key]} />
                </View>
              ) : null}
            </View>
          );
        })}
      </Card>
    </Section>
  );
}
