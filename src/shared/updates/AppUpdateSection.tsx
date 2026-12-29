/**
 * Settings / Account "App" section for both apps: version and running update, "Check for updates", and the action
 * the check found (install the APK, or restart into the downloaded update).
 */
import { Alert, Platform } from 'react-native';
import { Button, Card, Row, Section } from '../components/ui';
import { sizeLabel, versionLabel, type AppName } from './decision';
import { useUpdateReady } from './UpdateBanner';
import { checkForAppUpdate, installApk, isEmbedded, nativeVersion, restartToUpdate, runningUpdateId } from './updater';

export function AppUpdateSection({ app, blocked, blockedReason }: { app: AppName; blocked: boolean; blockedReason: string }) {
  const { otaReady, apk, state } = useUpdateReady();
  const busy = state.status === 'checking' || state.status === 'downloading';

  const footer = otaReady
    ? blocked
      ? `An update is ready. ${blockedReason}`
      : 'An update is ready. Restart the app to use it.'
    : state.status === 'apk-available' && apk
      ? state.message || `Version ${apk.version} is available${sizeLabel(apk.size) ? ` (${sizeLabel(apk.size)})` : ''}.`
      : state.status === 'up-to-date'
        ? state.message || "You're up to date."
        : state.status === 'error'
          ? `Update check failed: ${state.message}`
          : state.status === 'downloading'
            ? 'Downloading the update…'
            : undefined;

  const onInstall = () => {
    if (!apk) return;
    if (blocked) {
      Alert.alert('Not right now', blockedReason);
      return;
    }
    Alert.alert(`Install version ${apk.version}?`, 'The app closes while Android installs the new version.', [
      { text: 'Later', style: 'cancel' },
      { text: 'Install', onPress: () => void installApk(app) },
    ]);
  };

  return (
    <Section title="App" footer={footer}>
      <Card>
        <Row first title="Version" value={versionLabel(nativeVersion(), runningUpdateId(), isEmbedded())} />
        {Platform.OS === 'android' ? (
          otaReady ? (
            <Button title="Restart to update" onPress={restartToUpdate} disabled={blocked} />
          ) : apk ? (
            <Button title={`Install ${apk.version}`} onPress={onInstall} loading={busy} />
          ) : (
            <Button variant="secondary" title="Check for updates" onPress={() => void checkForAppUpdate(app)} loading={busy} />
          )
        ) : null}
      </Card>
    </Section>
  );
}
