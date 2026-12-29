import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Cropper } from '@/customer/components/Cropper';
import { ChipGroup, ErrorBanner, ProgressBar, SignInGate, Stepper } from '@/customer/components/controls';
import { Banner, Body, Button, Card, EmptyState, Screen } from '@/shared/components/ui';
import { choiceOption, numberOption, selectionMode } from '@/customer/lib/catalog';
import { initialView, viewToCrop, type CropView } from '@/customer/lib/cropMath';
import { makePhotoSheet } from '@/customer/lib/data';
import { draftStore, newId } from '@/customer/lib/draft';
import { apiError, errorMessage } from '@/customer/lib/errors';
import { imageSlots, photoAspect, photoCell, PHOTO_MAX_SOURCE_PIXELS, PHOTO_SIZES_MM, PHOTO_WARNING_TEXT, type PassportSize, type PhotoProductId } from '@/customer/lib/photoContract';
import { sessionStore } from '@/customer/lib/session';
import { createStore, useStore } from '@/shared/store';
import { uploadOrderFile } from '@/customer/lib/uploads';
import { radius, space, type, useTheme } from '@/shared/theme';

type PhotoImage = {
  id: string;
  uri: string;
  natural: { width: number; height: number };
  view: CropView;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  receipt?: string;
  error?: string;
};

type PhotoState = { product?: PhotoProductId; perSheet?: number; size: PassportSize; sheets: number; images: PhotoImage[]; active?: string };

/** Kept outside the screen so going back and forth keeps the photos. */
const photoStore = createStore<PhotoState>({ size: 'passport_35x45', sheets: 1, images: [] });

const MAX_LONG_SIDE = 5000;

function patchImage(id: string, patch: Partial<PhotoImage>) {
  photoStore.set((s) => ({ images: s.images.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  draftStore.set({ photoSheet: undefined, checkout: undefined });
}

/** Bakes in the EXIF orientation and re-encodes as JPEG, so the crop's pixels match the server's. */
async function normalise(uri: string, width: number, height: number) {
  const ctx = ImageManipulator.manipulate(uri);
  const long = Math.max(width, height);
  if (long > MAX_LONG_SIDE || width * height > PHOTO_MAX_SOURCE_PIXELS) {
    if (width >= height) ctx.resize({ width: MAX_LONG_SIDE, height: null });
    else ctx.resize({ width: null, height: MAX_LONG_SIDE });
  }
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
  return { uri: out.uri, width: out.width, height: out.height };
}

async function choose(source: 'camera' | 'library'): Promise<ImagePicker.ImagePickerAsset | null> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access', 'Allow camera access in Settings to take a photo, or choose one from your library.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
      return null;
    }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
    return r.canceled ? null : r.assets[0];
  }
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, shouldDownloadFromNetwork: true });
  return r.canceled ? null : r.assets[0];
}

function askSource(onPick: (s: 'camera' | 'library') => void) {
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions({ options: ['Take photo', 'Choose from library', 'Cancel'], cancelButtonIndex: 2 }, (i) => {
      if (i === 0) onPick('camera');
      if (i === 1) onPick('library');
    });
  } else {
    Alert.alert('Add a photo', undefined, [
      { text: 'Take photo', onPress: () => onPick('camera') },
      { text: 'Choose from library', onPress: () => onPick('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }
}

export default function PhotosScreen() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const draft = useStore(draftStore);
  const state = useStore(photoStore);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const mode = selectionMode(draft.selected, draft.products);
  const productId = mode.kind === 'photo' ? mode.product : undefined;
  const product = draft.products.find((p) => p.id === productId);
  const defaultPerSheet = Number(choiceOption(product, 'perSheet')?.default ?? 1);

  // A different product starts over with its own defaults
  useEffect(() => {
    if (!productId || photoStore.get().product === productId) return;
    photoStore.set({ product: productId, perSheet: defaultPerSheet, sheets: 1, images: [], active: undefined, size: 'passport_35x45' });
    draftStore.set({ photoSheet: undefined });
  }, [productId, defaultPerSheet]);

  if (!draft.shop || !productId || !product) {
    return (
      <Screen>
        <EmptyState icon={{ ios: 'photo', android: 'photo' }} title="Choose a photo service" message="Go back to the shop and pick passport photos, ID card copy or mini prints." action={<Button title="Back" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  if (session.status !== 'signed-in') {
    return (
      <Screen>
        <SignInGate reason="Your photos are uploaded to your FunPrinting account so only you and the shop can see them." />
      </Screen>
    );
  }

  const perSheetOpt = choiceOption(product, 'perSheet');
  const sheetsOpt = numberOption(product, 'copies');
  const perSheet = state.product === productId && state.perSheet ? state.perSheet : defaultPerSheet;
  const size = productId === 'passport_photo' ? state.size : undefined;
  const aspect = photoAspect(productId, { perSheet, size });
  const cellMm = photoCell(productId, { perSheet, size });
  const slots = imageSlots(productId, perSheet);
  const images = state.product === productId ? state.images.slice(0, slots.max) : [];
  const active = images.find((i) => i.id === state.active) ?? images[images.length - 1];
  const sheet = draft.photoSheet;

  const invalidate = () => draftStore.set({ photoSheet: undefined, checkout: undefined });

  const add = (source: 'camera' | 'library') => {
    (async () => {
      setError(undefined);
      const asset = await choose(source);
      if (!asset) return;
      let img: { uri: string; width: number; height: number };
      try {
        img = await normalise(asset.uri, asset.width, asset.height);
      } catch (e) {
        setError(errorMessage(e, 'Could not open this photo.'));
        return;
      }
      const id = newId();
      const entry: PhotoImage = { id, uri: img.uri, natural: { width: img.width, height: img.height }, view: initialView({ width: img.width, height: img.height }), status: 'uploading', progress: 0 };
      photoStore.set((s) => ({ images: [...s.images, entry], active: id }));
      invalidate();
      try {
        const r = await uploadOrderFile({ uri: img.uri, name: `photo-${id.slice(0, 8)}.jpg`, mimeType: 'image/jpeg' }, (p) => patchImage(id, { progress: p }));
        patchImage(id, { status: 'ready', progress: 1, receipt: r.receipt });
      } catch (e) {
        patchImage(id, { status: 'error', error: errorMessage(e, 'Upload failed') });
      }
    })();
  };

  const remove = (id: string) => {
    photoStore.set((s) => ({ images: s.images.filter((i) => i.id !== id), active: undefined }));
    invalidate();
  };

  const make = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const res = await makePhotoSheet({
        product: productId,
        perSheet,
        ...(size ? { size } : {}),
        images: images.map((i) => ({ receipt: i.receipt!, crop: viewToCrop(i.view, i.natural, aspect) })),
      });
      if (!res.ok || !res.data?.receipt) throw new Error(apiError(res, 'Could not make the sheet'));
      draftStore.set({
        photoSheet: {
          kind: 'photo',
          receipt: res.data.receipt,
          name: res.data.fileName,
          product: productId,
          perSheet: res.data.perSheet,
          copies: state.sheets,
          preview: res.data.preview,
          effectiveDpi: res.data.effectiveDpi,
          warnings: res.data.warnings.map((w) => PHOTO_WARNING_TEXT[w] ?? w),
        },
        checkout: undefined,
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = images.length >= slots.min && images.every((i) => i.status === 'ready' && i.receipt);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Screen>
        <Body>
          {product.label} at {draft.shop.name}. Each sheet is A4 photo paper.
        </Body>
        <Card>
          {perSheetOpt ? (
            <ChipGroup
              label={perSheetOpt.label}
              value={perSheet}
              options={perSheetOpt.choices.map((c) => ({ value: Number(c.value), label: c.label }))}
              onChange={(v: number) => {
                photoStore.set({ perSheet: v });
                invalidate();
              }}
            />
          ) : null}
          {productId === 'passport_photo' ? (
            <ChipGroup
              label="Photo size"
              value={state.size}
              options={(Object.keys(PHOTO_SIZES_MM) as PassportSize[]).map((k) => ({ value: k, label: PHOTO_SIZES_MM[k].label }))}
              onChange={(v: PassportSize) => {
                photoStore.set({ size: v });
                invalidate();
              }}
            />
          ) : null}
          <Stepper
            label="Sheets"
            value={state.sheets}
            min={sheetsOpt?.min ?? 1}
            max={sheetsOpt?.max ?? 100}
            onChange={(v) => {
              photoStore.set({ sheets: v });
              if (sheet) draftStore.set({ photoSheet: { ...sheet, copies: v }, checkout: undefined });
            }}
          />
        </Card>

        <View style={styles.thumbs}>
          {images.map((img, i) => (
            <Pressable
              key={img.id}
              onPress={() => photoStore.set({ active: img.id })}
              accessibilityRole="button"
              accessibilityLabel={`${slots.labels[i] ?? `Photo ${i + 1}`}${img.status === 'uploading' ? ', uploading' : img.status === 'error' ? ', upload failed' : ''}`}
              accessibilityState={{ selected: active?.id === img.id }}
              style={[styles.thumb, { borderColor: active?.id === img.id ? colors.primary : colors.border }]}
            >
              <Image source={{ uri: img.uri }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors />
              <Text style={[type.caption, styles.thumbLabel]}>{slots.labels[i]}</Text>
              {img.status === 'uploading' ? (
                <View style={styles.thumbProgress}>
                  <ProgressBar value={img.progress} />
                </View>
              ) : null}
            </Pressable>
          ))}
          {images.length < slots.max ? (
            <Pressable onPress={() => askSource(add)} accessibilityRole="button" accessibilityLabel={`Add ${slots.labels[images.length] ?? 'photo'}`} style={[styles.thumb, styles.addThumb, { borderColor: colors.border, backgroundColor: colors.surface }]}>
              <Text style={[type.title, { color: colors.primary }]}>+</Text>
              <Text style={[type.caption, { color: colors.textSecondary, textAlign: 'center' }]}>{slots.labels[images.length]}</Text>
            </Pressable>
          ) : null}
        </View>

        {active ? (
          <Card>
            <Text style={[type.headline, { color: colors.text }]}>Crop {slots.labels[images.indexOf(active)]?.toLowerCase() ?? 'photo'}</Text>
            <Cropper uri={active.uri} natural={active.natural} aspect={aspect} view={active.view} printWidthMm={cellMm.width} onChange={(v) => patchImage(active.id, { view: v })} />
            {active.status === 'error' ? <ErrorBanner message={active.error ?? 'Upload failed'} /> : null}
            <Button title="Remove this photo" variant="destructive" onPress={() => remove(active.id)} />
          </Card>
        ) : (
          <EmptyState icon={{ ios: 'camera', android: 'photo_camera' }} title="Add a photo" message="Take a photo or choose one from your library, then crop it to the exact print size." />
        )}

        {error ? <ErrorBanner message={error} /> : null}

        {sheet ? (
          <Card>
            <Text style={[type.headline, { color: colors.text }]}>Your sheet</Text>
            <Image source={{ uri: sheet.preview }} style={[styles.preview, { borderColor: colors.border }]} resizeMode="contain" accessibilityLabel={`Preview of ${sheet.name}`} />
            <Body>
              {sheet.name} · {sheet.effectiveDpi} dpi · {state.sheets} sheet{state.sheets === 1 ? '' : 's'}
            </Body>
            {sheet.warnings.map((w) => (
              <Banner key={w} tone="warning" title={w} message="Use a sharper photo or zoom out for a better print." />
            ))}
          </Card>
        ) : null}
        <View style={{ height: 80 }} />
      </Screen>
      <SafeAreaView edges={['bottom']} style={[styles.bottom, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
        {sheet ? (
          <Button title="Continue" onPress={() => router.push('/order/checkout')} />
        ) : (
          <Button title="Make sheet" loading={busy} disabled={!ready} onPress={make} icon={{ ios: 'square.grid.2x2', android: 'grid_view' }} />
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  thumb: { width: 84, height: 84, borderRadius: radius.md, borderWidth: 2, overflow: 'hidden' },
  addThumb: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', padding: space.xs },
  thumbLabel: { position: 'absolute', left: 0, right: 0, bottom: 0, color: '#FFFFFF', backgroundColor: 'rgba(0,0,0,0.5)', textAlign: 'center', paddingVertical: 2 },
  thumbProgress: { position: 'absolute', left: space.xs, right: space.xs, top: space.xs },
  preview: { width: '100%', aspectRatio: 210 / 297, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.sm, backgroundColor: '#FFFFFF' },
  bottom: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
