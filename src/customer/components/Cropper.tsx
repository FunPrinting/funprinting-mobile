/**
 * Fixed-aspect photo cropper: drag to move, pinch to zoom, buttons to rotate and zoom
 * (the buttons also make it usable with a screen reader). The view is kept in SOURCE pixels
 * (src/lib/cropMath.ts, the web's crop maths), so the crop sent to /api/photo-sheet does not
 * depend on the screen size.
 *
 * Gestures run on the JS thread (react-native-gesture-handler with runOnJS); the image is
 * positioned from the view on each update, which is plenty for a still photo. Reanimated is
 * not needed for this.
 */
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Button } from '@/shared/components/ui';
import { cropDpi, cropSize, initialView, panView, rotated, rotateView, viewToCrop, zoomView, type CropView, type Size } from '@/customer/lib/cropMath';
import { radius, space, type, useTheme } from '@/shared/theme';

export function Cropper({
  uri,
  natural,
  aspect,
  view,
  onChange,
  printWidthMm,
}: {
  uri: string;
  natural: Size;
  aspect: number;
  view: CropView;
  onChange: (v: CropView) => void;
  printWidthMm: number;
}) {
  const { colors } = useTheme();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const maxW = screenW - space.lg * 2;
  const maxH = Math.min(screenH * 0.5, 460);
  const frameW = Math.min(maxW, maxH * aspect);
  const frameH = frameW / aspect;

  // Rebuilt on every render so the handlers always see the current view; changeX/Y and
  // scaleChange are deltas since the previous event
  const pan = Gesture.Pan()
    .runOnJS(true)
    .onChange((e) => onChange(panView(view, natural, aspect, e.changeX, e.changeY, frameW)));
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onChange((e) => onChange(zoomView(view, natural, aspect, view.zoom * e.scaleChange)));
  const gesture = Gesture.Simultaneous(pan, pinch);

  // Place the image so the crop fills the frame
  const c = cropSize(natural, aspect, view);
  const s = frameW / c.width;
  const r = rotated(natural, view.rotate);
  const left = -(view.cx - c.width / 2) * s;
  const top = -(view.cy - c.height / 2) * s;
  const centerX = left + (r.width * s) / 2;
  const centerY = top + (r.height * s) / 2;
  const imgW = natural.width * s;
  const imgH = natural.height * s;

  const crop = viewToCrop(view, natural, aspect);
  const dpi = cropDpi(crop, printWidthMm);
  const quality = dpi >= 250 ? 'Sharp' : dpi >= 150 ? 'Good' : 'Low resolution, may print blurry';

  return (
    <View style={{ gap: space.md, alignItems: 'center' }}>
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.frame, { width: frameW, height: frameH, borderColor: colors.primary, backgroundColor: colors.surfaceMuted }]}
          accessible
          accessibilityLabel="Photo crop area"
          accessibilityHint="Drag to move the photo, pinch to zoom. Use the buttons below to rotate or zoom."
        >
          <Image
            source={{ uri }}
            style={{ position: 'absolute', left: centerX - imgW / 2, top: centerY - imgH / 2, width: imgW, height: imgH, transform: [{ rotate: `${view.rotate}deg` }] }}
            resizeMode="stretch"
            accessibilityIgnoresInvertColors
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.thirds]}>
            <View style={[styles.vLine, { left: '33.3%' }]} />
            <View style={[styles.vLine, { left: '66.6%' }]} />
            <View style={[styles.hLine, { top: '33.3%' }]} />
            <View style={[styles.hLine, { top: '66.6%' }]} />
          </View>
        </View>
      </GestureDetector>
      <Text style={[type.footnote, { color: dpi < 150 ? colors.warning : colors.textTertiary }]}>Print quality: {quality}</Text>
      <View style={styles.buttons}>
        <Button title="↺" variant="secondary" accessibilityLabel="Rotate left" onPress={() => onChange(rotateView(view, natural, aspect, -1))} style={styles.btn} />
        <Button title="↻" variant="secondary" accessibilityLabel="Rotate right" onPress={() => onChange(rotateView(view, natural, aspect, 1))} style={styles.btn} />
        <Button title="−" variant="secondary" accessibilityLabel="Zoom out" onPress={() => onChange(zoomView(view, natural, aspect, view.zoom / 1.25))} style={styles.btn} />
        <Button title="+" variant="secondary" accessibilityLabel="Zoom in" onPress={() => onChange(zoomView(view, natural, aspect, view.zoom * 1.25))} style={styles.btn} />
        <Button title="Reset" variant="plain" onPress={() => onChange(initialView(natural, 0))} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', borderWidth: 2, borderRadius: radius.sm },
  thirds: { opacity: 0.5 },
  vLine: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: '#FFFFFF' },
  hLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: '#FFFFFF' },
  buttons: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', justifyContent: 'center' },
  btn: { minWidth: 52 },
});
