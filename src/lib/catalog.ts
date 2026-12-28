/**
 * What GET /api/shops/{code} returns (the web's src/lib/catalog.ts CatalogProduct and
 * src/lib/shops/public.ts PublicShop), plus helpers for the shop screen. Pure.
 */
import type { PhotoProductId } from './photoContract';

export type ProductId =
  | 'print_a4'
  | 'print_a3'
  | 'print_legal'
  | 'binding_spiral'
  | 'binding_perfect'
  | 'binding_staple'
  | 'lamination'
  | 'plastic_file'
  | PhotoProductId;

export type ProductCategory = 'document' | 'finishing' | 'photo';
export type ProductUnit = 'page' | 'book' | 'sheet' | 'item';
export type PageSize = 'A4' | 'A3' | 'Legal';
export type ColorMode = 'bw' | 'color' | 'mixed';
export type Sided = 'single' | 'double';
export type BindingType = 'spiral' | 'perfect' | 'staple';

export type ChoiceOption = { key: string; label: string; type: 'choice'; choices: { value: string | number; label: string }[]; default: string | number };
export type NumberOption = { key: string; label: string; type: 'number'; min: number; max: number; default: number };
export type ProductOption = ChoiceOption | NumberOption;

export interface CatalogProduct {
  id: ProductId;
  label: string;
  description: string;
  unit: ProductUnit;
  category: ProductCategory;
  /** lucide-react icon name on the web; mapped to SF Symbols / Material icons in the app. */
  icon: string;
  fromPrice: number;
  options: ProductOption[];
}

export interface PublicShop {
  id: string;
  code: string;
  name: string;
  address: { street?: string; city?: string; state?: string; zipCode?: string };
  location: { type: 'Point'; coordinates: [number, number] } | null;
  openHours: string | null;
  partnerId: string;
  businessName: string;
}

export const PRINT_PRODUCT_SIZE: Record<'print_a4' | 'print_a3' | 'print_legal', PageSize> = {
  print_a4: 'A4',
  print_a3: 'A3',
  print_legal: 'Legal',
};

export const PRINT_PRODUCT_FOR_SIZE: Record<PageSize, 'print_a4' | 'print_a3' | 'print_legal'> = {
  A4: 'print_a4',
  A3: 'print_a3',
  Legal: 'print_legal',
};

export const BINDING_LABEL: Record<BindingType, string> = { spiral: 'Spiral binding', perfect: 'Perfect binding', staple: 'Stapling' };

export function isPrintProduct(id: string): id is 'print_a4' | 'print_a3' | 'print_legal' {
  return id === 'print_a4' || id === 'print_a3' || id === 'print_legal';
}

export function isPhotoProduct(id: string): id is PhotoProductId {
  return id === 'passport_photo' || id === 'id_card_copy' || id === 'mini_prints';
}

export function choiceOption(product: CatalogProduct | undefined, key: string): ChoiceOption | undefined {
  const o = product?.options.find((x) => x.key === key);
  return o?.type === 'choice' ? o : undefined;
}

export function numberOption(product: CatalogProduct | undefined, key: string): NumberOption | undefined {
  const o = product?.options.find((x) => x.key === key);
  return o?.type === 'number' ? o : undefined;
}

/** What a document file can be given at this shop (sizes, binding types, lamination, plastic file). */
export function documentCapabilities(products: CatalogProduct[]) {
  const ids = new Set(products.map((p) => p.id));
  return {
    sizes: (['A4', 'A3', 'Legal'] as PageSize[]).filter((s) => ids.has(PRINT_PRODUCT_FOR_SIZE[s])),
    bindingTypes: (['spiral', 'staple', 'perfect'] as BindingType[]).filter((t) => ids.has(`binding_${t}` as ProductId)),
    lamination: ids.has('lamination'),
    plasticFile: ids.has('plastic_file'),
  };
}

export const CATEGORY_TITLE: Record<ProductCategory, string> = { document: 'Documents', finishing: 'Finishing', photo: 'Photo' };

export function groupByCategory(products: CatalogProduct[]): { category: ProductCategory; products: CatalogProduct[] }[] {
  return (['document', 'finishing', 'photo'] as ProductCategory[])
    .map((category) => ({ category, products: products.filter((p) => p.category === category) }))
    .filter((g) => g.products.length > 0);
}

/**
 * Selection rules on the shop screen: one thing to print (a paper size or one photo
 * product) plus any finishing for documents. Picking a photo product clears documents and
 * finishing, and the other way round.
 */
export function toggleProduct(selected: ProductId[], id: ProductId, products: CatalogProduct[]): ProductId[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const cat = byId.get(id)?.category;
  if (!cat) return selected;
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (cat === 'photo') return [id];
  const withoutPhoto = selected.filter((s) => byId.get(s)?.category !== 'photo');
  if (cat === 'document') return [...withoutPhoto.filter((s) => byId.get(s)?.category !== 'document'), id];
  // Finishing: one binding type at a time
  const next = id.startsWith('binding_') ? withoutPhoto.filter((s) => !s.startsWith('binding_')) : withoutPhoto;
  // Binding and a plastic file are one "finishing" choice on the web; keep them exclusive
  if (id === 'plastic_file') return [...next.filter((s) => !s.startsWith('binding_')), id];
  if (id.startsWith('binding_')) return [...next.filter((s) => s !== 'plastic_file'), id];
  return [...next, id];
}

export type SelectionMode = { kind: 'documents'; printProduct: 'print_a4' | 'print_a3' | 'print_legal' } | { kind: 'photo'; product: PhotoProductId } | { kind: 'none'; reason: string };

export function selectionMode(selected: ProductId[], products: CatalogProduct[]): SelectionMode {
  const photo = selected.find(isPhotoProduct);
  if (photo) return { kind: 'photo', product: photo };
  const print = selected.find(isPrintProduct);
  if (print) return { kind: 'documents', printProduct: print };
  if (selected.length) {
    const a4 = products.find((p) => isPrintProduct(p.id));
    if (a4 && isPrintProduct(a4.id)) return { kind: 'documents', printProduct: a4.id };
    return { kind: 'none', reason: 'This shop is not printing documents right now.' };
  }
  return { kind: 'none', reason: 'Choose what you want printed.' };
}
