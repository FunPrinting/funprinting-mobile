import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Icon } from '@/shared/components/ui';
import { WEB_HOSTS } from '@/shared/config';
import { parseLink } from '@/customer/lib/links';
import { radius, space, type } from '@/shared/theme';

export default function Scan() {
  const [permission, requestPermission] = useCameraPermissions();
  const [message, setMessage] = useState<string>();
  const handled = useRef(false);
  const lastBad = useRef('');

  const onScanned = (result: BarcodeScanningResult) => {
    if (handled.current) return;
    const parsed = parseLink(result.data, WEB_HOSTS);
    if (!parsed) {
      if (lastBad.current !== result.data) {
        lastBad.current = result.data;
        setMessage('This is not a FunPrinting shop QR code.');
      }
      return;
    }
    handled.current = true;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    if (parsed.kind === 'shop') router.replace({ pathname: '/s/[code]', params: { code: parsed.code } });
    else router.replace({ pathname: '/orders/[id]', params: { id: parsed.id } });
  };

  const close = (
    <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} style={styles.close}>
      <Icon name={{ ios: 'xmark', android: 'close' }} size={22} color="#FFFFFF" />
    </Pressable>
  );

  if (!permission) return <View style={styles.dark} />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={[styles.dark, { padding: space.xl, justifyContent: 'center', gap: space.lg }]}>
        {close}
        <Text style={[type.title, styles.light]}>Camera access</Text>
        <Text style={[type.body, styles.light]}>FunPrinting uses the camera to read the QR code on a print shop&apos;s poster. Nothing is recorded.</Text>
        {permission.canAskAgain ? (
          <Button title="Allow camera" onPress={requestPermission} />
        ) : (
          <Button title="Open Settings" onPress={() => Linking.openSettings()} />
        )}
        <Button title="Type the code instead" variant="plain" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.dark}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScanned} accessibilityLabel="Camera viewfinder" />
      <SafeAreaView style={styles.overlay} pointerEvents="box-none">
        {close}
        <View style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={styles.hint}>
          <Text style={[type.headline, styles.light, { textAlign: 'center' }]}>{message ?? 'Point at the QR code on the shop poster'}</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: '#000000' },
  light: { color: '#FFFFFF' },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xl },
  close: { position: 'absolute', top: space.xxl + space.lg, left: space.lg, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  frame: { width: 240, height: 240, borderRadius: radius.lg, borderWidth: 3, borderColor: '#FFFFFF' },
  hint: { backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.md, marginHorizontal: space.xl },
});
