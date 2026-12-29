import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Chip, ChipGroup, ErrorBanner, ProgressBar, SignInGate, Stepper } from '@/customer/components/controls';
import { Banner, Body, Button, Card, EmptyState, Field, Screen } from '@/shared/components/ui';
import { BINDING_LABEL, choiceOption, documentCapabilities, numberOption, PRINT_PRODUCT_FOR_SIZE, PRINT_PRODUCT_SIZE, selectionMode, type BindingType, type CatalogProduct, type ColorMode, type PageSize, type Sided } from '@/customer/lib/catalog';
import { fileProblem, MAX_FILES, parsePageRange, type Finishing } from '@/customer/lib/checkout';
import { draftStore, newId, removeDoc, updateDoc, type DraftDoc } from '@/customer/lib/draft';
import { errorMessage } from '@/customer/lib/errors';
import { sessionStore } from '@/customer/lib/session';
import { useStore } from '@/shared/store';
import { uploadOrderFile } from '@/customer/lib/uploads';
import { space, type, useTheme } from '@/shared/theme';

const DOC_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/webp',
];

const uploads = new Map<string, AbortController>();

function defaultsFor(products: CatalogProduct[], selected: string[]): Pick<DraftDoc, 'pageSize' | 'color' | 'sided' | 'copies' | 'finishing' | 'bindingType' | 'lamination'> {
  const mode = selectionMode(selected as never, products);
  const printId = mode.kind === 'documents' ? mode.printProduct : 'print_a4';
  const product = products.find((p) => p.id === printId);
  const binding = selected.find((s) => s.startsWith('binding_'))?.replace('binding_', '') as BindingType | undefined;
  return {
    pageSize: PRINT_PRODUCT_SIZE[printId],
    color: (choiceOption(product, 'color')?.default as ColorMode) ?? 'bw',
    sided: (choiceOption(product, 'sided')?.default as Sided) ?? 'single',
    copies: (numberOption(product, 'copies')?.default as number) ?? 1,
    finishing: binding ? 'binding' : selected.includes('plastic_file') ? 'file' : 'none',
    bindingType: binding,
    lamination: selected.includes('lamination') || undefined,
  };
}

async function startUpload(doc: DraftDoc) {
  const ctrl = new AbortController();
  uploads.set(doc.id, ctrl);
  try {
    const r = await uploadOrderFile({ uri: doc.uri, name: doc.name, size: doc.size }, (p) => updateDoc(doc.id, { progress: p }), ctrl.signal);
    if (r.pagesEstimated) {
      updateDoc(doc.id, { status: 'error', progress: 1, error: `We could not count the pages of “${r.name}”. Save it as a PDF and upload it again.` });
      return;
    }
    updateDoc(doc.id, { status: 'ready', progress: 1, receipt: r.receipt, pages: r.pages, name: r.name });
  } catch (e) {
    if (ctrl.signal.aborted) return;
    updateDoc(doc.id, { status: 'error', error: errorMessage(e, 'Upload failed') });
  } finally {
    uploads.delete(doc.id);
  }
}

function DocCard({ doc, products }: { doc: DraftDoc; products: CatalogProduct[] }) {
  const { colors } = useTheme();
  const caps = documentCapabilities(products);
  const product = products.find((p) => p.id === PRINT_PRODUCT_FOR_SIZE[doc.pageSize]);
  const colorOpt = choiceOption(product, 'color');
  const sidedOpt = choiceOption(product, 'sided');
  const copiesOpt = numberOption(product, 'copies');
  const set = (patch: Partial<DraftDoc>) => updateDoc(doc.id, patch);
  const problem = doc.status === 'ready' ? fileProblem(doc) : null;
  const range = doc.color === 'mixed' ? parsePageRange(doc.colorInput ?? '', doc.pages) : null;

  const finishingOptions: { value: string; label: string }[] = [{ value: 'none', label: 'None' }];
  caps.bindingTypes.forEach((t) => finishingOptions.push({ value: `binding_${t}`, label: BINDING_LABEL[t] }));
  if (caps.plasticFile) finishingOptions.push({ value: 'file', label: 'Plastic file' });
  const finishingValue = doc.finishing === 'binding' && doc.bindingType ? `binding_${doc.bindingType}` : doc.finishing === 'file' ? 'file' : 'none';
  const setFinishing = (v: string) => {
    if (v.startsWith('binding_')) set({ finishing: 'binding', bindingType: v.replace('binding_', '') as BindingType });
    else set({ finishing: v as Finishing, bindingType: undefined });
  };

  return (
    <Card>
      <View style={styles.titleRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.headline, { color: colors.text }]} numberOfLines={2}>
            {doc.name}
          </Text>
          <Text style={[type.footnote, { color: colors.textTertiary }]}>
            {doc.status === 'uploading' ? `Uploading… ${Math.round(doc.progress * 100)}%` : doc.status === 'ready' ? `${doc.pages} page${doc.pages === 1 ? '' : 's'}` : 'Upload failed'}
          </Text>
        </View>
        <Button
          title="Remove"
          variant="plain"
          onPress={() => {
            uploads.get(doc.id)?.abort();
            removeDoc(doc.id);
          }}
          accessibilityHint={`Removes ${doc.name} from the order`}
        />
      </View>
      {doc.status === 'uploading' ? <ProgressBar value={doc.progress} /> : null}
      {doc.status === 'error' ? (
        <ErrorBanner
          message={doc.error ?? 'Upload failed'}
          onRetry={() => {
            updateDoc(doc.id, { status: 'uploading', progress: 0, error: undefined });
            startUpload({ ...doc, status: 'uploading', progress: 0 });
          }}
        />
      ) : null}

      {caps.sizes.length > 1 ? <ChipGroup label="Paper size" value={doc.pageSize} options={caps.sizes.map((s) => ({ value: s, label: s }))} onChange={(v: PageSize) => set({ pageSize: v })} /> : null}
      {colorOpt && colorOpt.choices.length > 1 ? (
        <ChipGroup label="Colour" value={doc.color} options={colorOpt.choices.map((c) => ({ value: c.value as ColorMode, label: c.label }))} onChange={(v: ColorMode) => set({ color: v })} />
      ) : null}
      {doc.color === 'mixed' ? (
        <Field
          label="Pages in colour"
          value={doc.colorInput ?? ''}
          onChangeText={(t) => set({ colorInput: t })}
          placeholder="e.g. 1-3, 7"
          keyboardType="numbers-and-punctuation"
          hint={range?.errors[0] ?? range?.warnings[0] ?? (range?.pages.length ? `${range.pages.length} colour, ${doc.pages - range.pages.length} black & white` : 'The other pages print in black & white')}
        />
      ) : null}
      {sidedOpt && sidedOpt.choices.length > 1 ? (
        <ChipGroup label="Sides" value={doc.sided} options={sidedOpt.choices.map((c) => ({ value: c.value as Sided, label: c.label }))} onChange={(v: Sided) => set({ sided: v })} />
      ) : null}
      <Stepper label="Copies" value={doc.copies} min={copiesOpt?.min ?? 1} max={copiesOpt?.max ?? 100} onChange={(v) => set({ copies: v })} />
      {finishingOptions.length > 1 ? <ChipGroup label="Finishing" value={finishingValue} options={finishingOptions} onChange={setFinishing} /> : null}
      {caps.lamination ? (
        <View style={{ flexDirection: 'row' }}>
          <Chip label={doc.lamination ? 'Laminated ✓' : 'Laminate each sheet'} selected={Boolean(doc.lamination)} onPress={() => set({ lamination: !doc.lamination || undefined })} />
        </View>
      ) : null}
      {problem ? <Banner tone="warning" title={problem} /> : null}
    </Card>
  );
}

export default function DocumentsScreen() {
  const { colors } = useTheme();
  const session = useStore(sessionStore);
  const draft = useStore(draftStore);

  if (!draft.shop) {
    return (
      <Screen>
        <EmptyState icon={{ ios: 'storefront', android: 'storefront' }} title="Choose a shop first" message="Scan a shop's QR code to start an order." action={<Button title="Back to home" onPress={() => router.dismissTo('/')} />} />
      </Screen>
    );
  }
  if (session.status !== 'signed-in') {
    return (
      <Screen>
        <SignInGate reason="Your files are uploaded to your FunPrinting account so only you and the shop can see them." />
      </Screen>
    );
  }

  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: DOC_TYPES, multiple: true, copyToCacheDirectory: true });
    if (res.canceled) return;
    const room = MAX_FILES - draftStore.get().docs.length;
    const base = defaultsFor(draft.products, draft.selected);
    const added: DraftDoc[] = res.assets.slice(0, Math.max(0, room)).map((a) => ({
      kind: 'document',
      id: newId(),
      uri: a.uri,
      name: a.name,
      size: a.size,
      receipt: '',
      pages: 1,
      status: 'uploading',
      progress: 0,
      ...base,
    }));
    draftStore.set((s) => ({ docs: [...s.docs, ...added], checkout: undefined }));
    added.forEach((d) => startUpload(d));
  };

  const docs = draft.docs;
  const uploading = docs.some((d) => d.status === 'uploading');
  const blocked = docs.length === 0 || docs.some((d) => d.status !== 'ready' || fileProblem(d));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Screen>
        <Body>Printing at {draft.shop.name}. PDF, Word and image files up to 50 MB.</Body>
        {docs.length === 0 ? <EmptyState icon={{ ios: 'doc.badge.plus', android: 'upload_file' }} title="Add your files" message="Choose the documents you want printed. You can set colour, sides, copies and finishing for each file." /> : null}
        {docs.map((d) => (
          <DocCard key={d.id} doc={d} products={draft.products} />
        ))}
        {docs.length < MAX_FILES ? <Button title={docs.length ? 'Add more files' : 'Choose files'} variant={docs.length ? 'secondary' : 'primary'} onPress={pick} icon={{ ios: 'plus', android: 'add' }} /> : null}
        <View style={{ height: 80 }} />
      </Screen>
      <SafeAreaView edges={['bottom']} style={[styles.bottom, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
        <Text style={[type.footnote, { color: colors.textTertiary, textAlign: 'center' }]}>{uploading ? 'Waiting for uploads to finish…' : 'The shop’s exact price is shown on the next step, before you pay.'}</Text>
        <Button title="Continue" disabled={blocked} onPress={() => router.push('/order/checkout')} />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  bottom: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
