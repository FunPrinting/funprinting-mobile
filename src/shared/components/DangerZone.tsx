import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Field, Row } from '@/shared/components/ui';
import { accountConfirmOk, deletionHelpUrl, DELETE_WORD, type DeleteOutcome } from '@/shared/lib/accountDeletion';
import { space, type, useTheme } from '@/shared/theme';
/**
 * A destructive action that opens in place: what happens, a field where the exact text must be typed, and the
 * button that does it (enabled only once the text matches). Errors show under the field.
 */
export function TypedConfirm({
  title,
  explanation,
  prompt,
  placeholder,
  matches,
  actionTitle,
  onConfirm,
  first,
}: {
  title: string;
  explanation: string[];
  prompt: string;
  placeholder?: string;
  matches: (typed: string) => boolean;
  actionTitle: string;
  onConfirm: () => Promise<DeleteOutcome>;
  first?: boolean;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const close = () => {
    setOpen(false);
    setTyped('');
    setError(undefined);
  };
  const run = async () => {
    if (!matches(typed)) return;
    setBusy(true);
    setError(undefined);
    const r = await onConfirm();
    // On success the session ends and this screen goes away
    if (!r.ok) {
      setBusy(false);
      setError(r.message);
    }
  };
  if (!open) return <Row first={first} title={title} destructive onPress={() => setOpen(true)} />;
  return (
    <View style={[{ gap: space.sm, paddingVertical: space.sm }, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
      <Text style={[type.headline, { color: colors.danger }]}>{title}</Text>
      {explanation.map((line) => (
        <Body key={line}>{line}</Body>
      ))}
      <Field
        label={prompt}
        placeholder={placeholder}
        value={typed}
        onChangeText={(v) => {
          setTyped(v);
          setError(undefined);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        editable={!busy}
      />
      {error ? (
        <Text style={[type.footnote, { color: colors.danger }]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button variant="secondary" title="Cancel" onPress={close} disabled={busy} style={{ flex: 1 }} />
        <Button variant="destructive" title={actionTitle} onPress={run} loading={busy} disabled={!matches(typed)} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
/** "Delete my account": type DELETE, then `onDelete` (which signs out on success). */
export function DeleteAccountRow({ explanation, onDelete, first }: { explanation: string[]; onDelete: () => Promise<DeleteOutcome>; first?: boolean }) {
  return (
    <TypedConfirm
      first={first}
      title="Delete my account"
      explanation={explanation}
      prompt={`Type ${DELETE_WORD} to confirm`}
      placeholder={DELETE_WORD}
      matches={accountConfirmOk}
      actionTitle="Delete account"
      onConfirm={onDelete}
    />
  );
}
/** "How account deletion works" on the website the app is connected to. */
export function DeletionHelpRow({ webBase }: { webBase: string }) {
  return (
    <Row
      title="How account deletion works"
      icon={{ ios: 'questionmark.circle', android: 'help' }}
      onPress={() => WebBrowser.openBrowserAsync(deletionHelpUrl(webBase)).catch(() => Alert.alert('Could not open the page', deletionHelpUrl(webBase)))}
    />
  );
}
