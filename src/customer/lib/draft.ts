/**
 * The order being put together (in memory): the shop, what was picked on the shop screen,
 * the uploaded files with their options, and the last checkout result. Screens read it with
 * useStore(draftStore); leaving a screen keeps it, so Android back never loses uploads.
 */
import * as Crypto from 'expo-crypto';
import type { CatalogProduct, ProductId, PublicShop } from './catalog';
import type { DocumentFile, PhotoSheetFile } from './checkout';
import type { CheckoutResult } from './data';
import { createStore } from '../../shared/store';

export type DraftDoc = DocumentFile & {
  id: string;
  uri: string;
  size?: number;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  error?: string;
  pagesEstimated?: boolean;
};

export type DraftPhotoSheet = PhotoSheetFile & {
  preview: string;
  effectiveDpi: number;
  warnings: string[];
};

export type DraftState = {
  shop?: PublicShop;
  products: CatalogProduct[];
  selected: ProductId[];
  docs: DraftDoc[];
  photoSheet?: DraftPhotoSheet;
  /** Stable while the order is unchanged, so a retried "Place order" is not a second order. */
  checkoutKey?: string;
  checkoutSignature?: string;
  checkout?: CheckoutResult;
};

export const draftStore = createStore<DraftState>({ products: [], selected: [], docs: [] });

export function startDraft(shop: PublicShop, products: CatalogProduct[]) {
  const cur = draftStore.get();
  if (cur.shop?.id === shop.id) {
    draftStore.set({ shop, products });
    return;
  }
  draftStore.set({ shop, products, selected: [], docs: [], photoSheet: undefined, checkout: undefined, checkoutKey: undefined, checkoutSignature: undefined });
}

export function updateDoc(id: string, patch: Partial<DraftDoc>) {
  draftStore.set((s) => ({ docs: s.docs.map((d) => (d.id === id ? ({ ...d, ...patch } as DraftDoc) : d)), checkout: undefined }));
}

export function removeDoc(id: string) {
  draftStore.set((s) => ({ docs: s.docs.filter((d) => d.id !== id), checkout: undefined }));
}

/** The idempotency key for this exact order; a changed order gets a new one. */
export function checkoutKeyFor(signature: string): string {
  const s = draftStore.get();
  if (s.checkoutKey && s.checkoutSignature === signature) return s.checkoutKey;
  const key = Crypto.randomUUID();
  draftStore.set({ checkoutKey: key, checkoutSignature: signature });
  return key;
}

export function clearOrder() {
  draftStore.set({ selected: [], docs: [], photoSheet: undefined, checkout: undefined, checkoutKey: undefined, checkoutSignature: undefined });
}

export const newId = () => Crypto.randomUUID();
