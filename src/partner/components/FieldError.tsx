import { Text } from 'react-native';
import { type, useTheme } from '@/shared/theme';

/** A form field's error under it, in the danger colour; nothing when there is no error. */
export function FieldError({ message }: { message?: string }) {
  const { colors } = useTheme();
  if (!message) return null;
  return (
    <Text style={[type.caption, { color: colors.danger, marginTop: -4 }]} accessibilityLiveRegion="polite">
      {message}
    </Text>
  );
}
