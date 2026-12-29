import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';
import { Button, Field } from '@/shared/components/ui';
import { validCancelReason } from '@/partner/lib/jobLogic';
import { space, type, useTheme } from '@/shared/theme';

/**
 * Asks for a reason before a job action (Alert.prompt is iOS-only).
 * `required`: 3-200 characters, as the server checks for cancel.
 * Give it a key per job so each one starts empty.
 */
export function ReasonModal({
  visible,
  title,
  message,
  label,
  placeholder,
  confirmTitle,
  destructive,
  required,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  title: string;
  message: string;
  label: string;
  placeholder?: string;
  confirmTitle: string;
  destructive?: boolean;
  required?: boolean;
  busy?: boolean;
  error?: string;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [reason, setReason] = useState('');
  const ok = required ? validCancelReason(reason) : reason.trim().length <= 200;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: space.lg }}>
          {/* Inner Pressable stops taps on the card from closing it */}
          <Pressable onPress={() => undefined} style={{ backgroundColor: colors.surface, borderRadius: 16, padding: space.lg, gap: space.md }} accessibilityViewIsModal>
            <Text style={[type.title, { color: colors.text }]} accessibilityRole="header">
              {title}
            </Text>
            <Text style={[type.subhead, { color: colors.textSecondary }]}>{message}</Text>
            <Field
              label={label}
              hint={required ? 'Required, 3 to 200 characters. The customer sees it.' : 'Optional'}
              value={reason}
              onChangeText={(t) => setReason(t.slice(0, 200))}
              placeholder={placeholder}
              maxLength={200}
              autoFocus
              multiline
            />
            {error ? (
              <Text style={[type.footnote, { color: colors.danger }]} accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="Back" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
              <Button title={confirmTitle} variant={destructive ? 'destructive' : 'primary'} onPress={() => onSubmit(reason.trim())} disabled={!ok} loading={busy} style={{ flex: 1 }} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
