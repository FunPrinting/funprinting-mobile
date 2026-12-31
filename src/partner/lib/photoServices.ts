/**
 * Photo prints in the Shop tab: passport photos, ID card copy and mini prints, each switched
 * on or off with a price per sheet. Pure, no React Native imports (tested with node --test).
 *
 * Server (`/api/partner/profile`):
 * - `servicesOffered.photo: { passport, idCard, miniPrints }` (booleans)
 * - `pricing.photo: { passportSheet, idCardSheet, miniPrintSheet }` (₹ per sheet, 0–100000)
 * Old shops may have neither: services start off, prices empty.
 */
import type { FieldErrors } from './onboarding.ts';

export type PhotoKey = 'passport' | 'idCard' | 'miniPrints';
export type PhotoPriceKey = 'passportSheet' | 'idCardSheet' | 'miniPrintSheet';
/** What the Shop tab edits: one switch and one price text per service. */
export type PhotoForm = Record<PhotoKey, { enabled: boolean; price: string }>;
export type PhotoProfile = {
  servicesOffered?: { photo?: Partial<Record<PhotoKey, unknown>> };
  pricing?: { photo?: Partial<Record<PhotoPriceKey, unknown>> };
};
export type PhotoPayload = {
  servicesOffered: { photo: Record<PhotoKey, boolean> };
  pricing: { photo: Partial<Record<PhotoPriceKey, number>> };
};

export const PHOTO_MAX_PRICE = 100000;

export const PHOTO_SERVICES: readonly { key: PhotoKey; priceKey: PhotoPriceKey; title: string; subtitle: string; placeholder: string }[] = [
  { key: 'passport', priceKey: 'passportSheet', title: 'Passport photos', subtitle: '4, 6 or 8 photos on one sheet of photo paper', placeholder: '40' },
  { key: 'idCard', priceKey: 'idCardSheet', title: 'ID card copy', subtitle: 'Front and back of an ID card on one sheet (1, 2 or 4 cards)', placeholder: '10' },
  { key: 'miniPrints', priceKey: 'miniPrintSheet', title: 'Mini prints', subtitle: 'Small photo prints, 2, 4 or 6 on one sheet', placeholder: '30' },
];

export const PHOTO_PRICE_ERROR = 'Enter a price per sheet from ₹0 to ₹1,00,000.';

/** A price typed by the partner, or null when it is empty, not a number, negative or too high. */
export function parsePhotoPrice(text: string): number | null {
  const s = text.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= PHOTO_MAX_PRICE ? n : null;
}

/** The form from `GET /api/partner/profile`'s `partner`; missing services are off, missing prices empty. */
export function parsePhotoForm(partner: PhotoProfile | null | undefined): PhotoForm {
  const on = partner?.servicesOffered?.photo ?? {};
  const prices = partner?.pricing?.photo ?? {};
  const form = {} as PhotoForm;
  for (const s of PHOTO_SERVICES) {
    const p = prices[s.priceKey];
    form[s.key] = {
      enabled: on[s.key] === true,
      price: typeof p === 'number' && Number.isFinite(p) && p >= 0 ? String(p) : '',
    };
  }
  return form;
}

/** An enabled service needs a valid price; a switched-off one is not checked. */
export function validatePhotoForm(form: PhotoForm): FieldErrors<PhotoKey> {
  const e: FieldErrors<PhotoKey> = {};
  for (const s of PHOTO_SERVICES) {
    if (form[s.key].enabled && parsePhotoPrice(form[s.key].price) === null) e[s.key] = PHOTO_PRICE_ERROR;
  }
  return e;
}

/**
 * The photo part of the save body. Every switch is sent; a price is sent when it is valid
 * (a switched-off service with an empty or bad price leaves the server's price alone).
 * Call validatePhotoForm first: an enabled service with a bad price is left out here too.
 */
export function photoPayload(form: PhotoForm): PhotoPayload {
  const photo = {} as Record<PhotoKey, boolean>;
  const prices: Partial<Record<PhotoPriceKey, number>> = {};
  for (const s of PHOTO_SERVICES) {
    photo[s.key] = form[s.key].enabled;
    const n = parsePhotoPrice(form[s.key].price);
    if (n !== null) prices[s.priceKey] = n;
  }
  return { servicesOffered: { photo }, pricing: { photo: prices } };
}
