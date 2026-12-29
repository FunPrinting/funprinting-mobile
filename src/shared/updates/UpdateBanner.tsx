/**
 * "An update is ready" banner (CampusFleet OtaUpdateBanner): a downloaded OTA update offers "Restart", a new APK
 * offers "Install". Never restarts or installs on its own. While `blocked` (Partner: printing; Customer: checkout or
 * payment) the banner stays hidden, so nobody restarts the app in the middle of it.
 */
import * as Updates from 'expo-updates';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../store';
import { radius, space, type, useTheme } from '../theme';
import type { AppName } from './decision';
import { installApk, restartToUpdate, updateStore } from './updater';

export function useUpdateReady() {
  const { isUpdatePending } = Updates.useUpdates();
  const state = useStore(updateStore);
  const otaReady = (Updates.isEnabled && isUpdatePending) || state.status === 'ota-ready';
  const apk = state.status === 'apk-available' || state.status === 'downloading' ? state.apk : undefined;
  return { otaReady, apk, state };
}

export function UpdateBanner({ app, appName, blocked }: { app: AppName; appName: string; blocked: boolean }) {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const { otaReady, apk, state } = useUpdateReady();
  if (blocked || state.status === 'downloading' || (!otaReady && !apk)) return null;
  const title = otaReady ? `An update to ${appName} is ready.` : `${appName} ${apk?.version} is available.`;
  const action = otaReady ? 'Restart' : 'Install';
  return (
    <View style={[styles.wrap, { top: top + space.sm }]} pointerEvents="box-none">
      <View style={[styles.bar, { backgroundColor: colors.text }]}>
        <Text style={[type.headline, styles.flex, { color: colors.background }]}>{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={otaReady ? 'Restart to update' : 'Install the new version'}
          onPress={() => (otaReady ? restartToUpdate() : void installApk(app))}
          style={({ pressed }) => [styles.btn, { backgroundColor: colors.primary, opacity: pressed ? 0.75 : 1 }]}
        >
          <Text style={[type.headline, { color: colors.onPrimary }]}>{action}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.md, right: space.md, zIndex: 50 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.lg, paddingLeft: space.lg, paddingRight: space.sm, paddingVertical: space.sm },
  flex: { flex: 1, minWidth: 0 },
  btn: { minHeight: 44, paddingHorizontal: space.lg, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
