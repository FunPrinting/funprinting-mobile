/**
 * Builds the POST /api/checkout body (the web's printCheckoutSchema in
 * src/lib/payments/checkout.ts) from the order the customer put together. Pure.
 *
 * The server prices the order from its own data; the app sends only choices and upload
 * receipts. Errors here are shown to the customer before anything is sent.
 */
import { PRINT_PRODUCT_FOR_SIZE, type BindingType, type ColorMode, type PageSize, type Sided } from './catalog.ts';
import type { PhotoProductId } from './photoContract';

export const MAX_COPIES = 100;
export const MAX_FILES = 20;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export type Finishing = 'none' | 'binding' | 'file';

export interface DocumentFile {
  kind: 'document';
  receipt: string;
  name: string;
  pages: number;
  pageSize: PageSize;
  color: ColorMode;
  /** Colour pages as typed, e.g. "1-3, 7" (mixed only). */
  colorInput?: string;
  sided: Sided;
  copies: number;
  finishing: Finishing;
  bindingType?: BindingType;
  lamination?: boolean;
}

export interface PhotoSheetFile {
  kind: 'photo';
  receipt: string;
  name: string;
  product: PhotoProductId;
  perSheet: number;
  /** Sheets wanted (the PDF is one sheet). */
  copies: number;
}

export type OrderFile = DocumentFile | PhotoSheetFile;

export type Slot = { date: string; slotId: string; label?: string; startTime?: string; endTime?: string; target?: 'store' | 'pickup_point' };

export type PickupChoice = { type: 'pickup'; partnerId: string; shopId?: string; pickupPoint?: string; slot?: Slot };
export type DeliveryChoice = {
  type: 'delivery';
  partnerId: string;
  shopId?: string;
  speed: 'standard' | 'express' | 'sameday' | 'shop';
  recipientName: string;
  recipientPhone: string;
  address: string;
  flatBuilding?: string;
  landmark?: string;
  city: string;
  state: string;
  pinCode: string;
  location?: { lat: number; lng: number };
};

export type Customer = { name: string; phone: string; email: string };

export class CheckoutInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckoutInputError';
  }
}

export type PageRange = { pages: number[]; errors: string[]; warnings: string[] };

/** "1-3, 5, 9-" → pages (same rules as the web's parsePageRange). */
export function parsePageRange(input: string, maxPages: number): PageRange {
  const out: PageRange = { pages: [], errors: [], warnings: [] };
  const set = new Set<number>();
  for (const raw of input.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d+)\s*-\s*(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : maxPages;
      if (start < 1) out.errors.push(`“${part}”: pages start at 1`);
      else if (end < start) out.errors.push(`“${part}”: the first page must come before the last`);
      else if (start > maxPages) out.warnings.push(`“${part}”: the document has only ${maxPages} pages`);
      else {
        if (end > maxPages) out.warnings.push(`“${part}”: the document has only ${maxPages} pages, using ${start}-${maxPages}`);
        for (let p = start; p <= Math.min(end, maxPages); p++) set.add(p);
      }
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1) out.errors.push(`“${part}”: pages start at 1`);
      else if (p > maxPages) out.warnings.push(`Page ${p} doesn’t exist (the document has ${maxPages} pages)`);
      else set.add(p);
    } else {
      out.errors.push(`“${part}” isn’t a page number or range like 2-5`);
    }
  }
  out.pages = [...set].sort((a, b) => a - b);
  return out;
}

/** What blocks ordering this file, if anything. */
export function fileProblem(f: OrderFile): string | null {
  if (!f.receipt) return 'Still uploading';
  if (!Number.isInteger(f.copies) || f.copies < 1 || f.copies > MAX_COPIES) return `Copies must be between 1 and ${MAX_COPIES}`;
  if (f.kind === 'document' && f.color === 'mixed') {
    const r = parsePageRange(f.colorInput ?? '', f.pages);
    if (r.errors.length) return r.errors[0];
    if (!r.pages.length) return 'Enter the pages to print in colour, or choose Black & white';
    if (r.pages.length === f.pages) return 'All pages are in colour: choose Colour instead';
  }
  if (f.kind === 'document' && f.finishing === 'binding' && !f.bindingType) return 'Choose a binding type';
  return null;
}

/** One entry of checkout `files`. */
export function fileOptions(f: OrderFile) {
  if (f.kind === 'photo') {
    return { receipt: f.receipt, product: f.product, perSheet: f.perSheet, pageSize: 'A4' as const, color: 'color' as const, sided: 'single' as const, copies: f.copies };
  }
  const out: {
    receipt: string;
    product: 'print_a4' | 'print_a3' | 'print_legal';
    pageSize: PageSize;
    color: ColorMode;
    sided: Sided;
    copies: number;
    colorPages?: number[];
    service?: 'binding' | 'file' | 'service';
    bindingType?: BindingType;
    lamination?: boolean;
    plasticFile?: boolean;
  } = {
    receipt: f.receipt,
    product: PRINT_PRODUCT_FOR_SIZE[f.pageSize],
    pageSize: f.pageSize,
    color: f.color,
    sided: f.sided,
    copies: f.copies,
    service: f.finishing === 'binding' ? 'binding' : f.finishing === 'file' ? 'file' : 'service',
  };
  if (f.color === 'mixed') out.colorPages = parsePageRange(f.colorInput ?? '', f.pages).pages;
  if (f.finishing === 'binding') out.bindingType = f.bindingType;
  if (f.finishing === 'file') out.plasticFile = true;
  if (f.lamination) out.lamination = true;
  return out;
}

const PHONE = /^\+?\d[\d\s-]{8,14}\d$/;
const PIN = /^[1-9]\d{5}$/;

function deliveryBody(d: PickupChoice | DeliveryChoice) {
  if (!OBJECT_ID.test(d.partnerId)) throw new CheckoutInputError('Choose a print shop');
  if (d.shopId !== undefined && !OBJECT_ID.test(d.shopId)) throw new CheckoutInputError('Choose a print shop');
  const base = { partnerId: d.partnerId, ...(d.shopId ? { shopId: d.shopId } : {}) };
  if (d.type === 'pickup') {
    return {
      type: 'pickup' as const,
      ...base,
      ...(d.pickupPoint ? { partnerDeliveryPoint: d.pickupPoint } : {}),
      ...(d.slot ? { scheduledSlot: { ...d.slot, target: d.pickupPoint ? ('pickup_point' as const) : ('store' as const) } } : {}),
    };
  }
  if (!d.recipientName.trim() || !d.address.trim() || !d.city.trim() || !d.state.trim()) throw new CheckoutInputError('Please complete the delivery address');
  if (!PHONE.test(d.recipientPhone.trim())) throw new CheckoutInputError('Enter a valid phone number for the recipient');
  if (!PIN.test(d.pinCode.trim())) throw new CheckoutInputError('Please enter a valid 6-digit pincode');
  return {
    type: 'delivery' as const,
    ...base,
    speed: d.speed,
    recipientName: d.recipientName.trim(),
    recipientPhone: d.recipientPhone.trim(),
    address: d.address.trim(),
    ...(d.flatBuilding?.trim() ? { flatBuilding: d.flatBuilding.trim() } : {}),
    ...(d.landmark?.trim() ? { landmark: d.landmark.trim() } : {}),
    city: d.city.trim(),
    state: d.state.trim(),
    pinCode: d.pinCode.trim(),
    ...(d.location ? { location: { lat: d.location.lat, lng: d.location.lng } } : {}),
  };
}

export function buildCheckoutBody(input: {
  idempotencyKey: string;
  customer: Customer;
  files: OrderFile[];
  delivery: PickupChoice | DeliveryChoice;
  paymentMethod: 'online' | 'cod';
}) {
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 64) throw new CheckoutInputError('Invalid request');
  const name = input.customer.name.trim();
  const phone = input.customer.phone.trim();
  const email = input.customer.email.trim();
  if (!name) throw new CheckoutInputError('Enter your name');
  if (!PHONE.test(phone)) throw new CheckoutInputError('Enter a valid phone number');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CheckoutInputError('Enter a valid email');
  if (!input.files.length) throw new CheckoutInputError('Add at least one file');
  if (input.files.length > MAX_FILES) throw new CheckoutInputError(`At most ${MAX_FILES} files per order`);
  input.files.forEach((f, i) => {
    const problem = fileProblem(f);
    if (problem) throw new CheckoutInputError(`“${f.name || `File ${i + 1}`}”: ${problem}`);
  });
  if (input.paymentMethod === 'cod' && input.delivery.type !== 'pickup') throw new CheckoutInputError('Cash on pickup is only for pickup orders');
  return {
    idempotencyKey: input.idempotencyKey,
    customerInfo: { name, phone, email },
    files: input.files.map(fileOptions),
    delivery: deliveryBody(input.delivery),
    paymentMethod: input.paymentMethod,
  };
}

export type CheckoutBody = ReturnType<typeof buildCheckoutBody>;

/** Parcel weight for delivery quotes (the web's parcelWeightKg). */
export function parcelWeightKg(files: OrderFile[], pagesOf: (f: OrderFile) => number = (f) => (f.kind === 'document' ? f.pages : 1)): number {
  const grams =
    files.reduce((sum, f) => {
      const size = f.kind === 'document' ? f.pageSize : 'A4';
      return sum + pagesOf(f) * f.copies * (size === 'A3' ? 10 : size === 'Legal' ? 6 : 5);
    }, 0) + 10;
  return Math.max(0.1, Math.round(grams / 10) / 100);
}

/** Amounts from /api/checkout are in paise. */
export function formatPaise(paise: number): string {
  return formatRupees(paise / 100);
}

export function formatRupees(rupees: number): string {
  const whole = Number.isInteger(rupees);
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}
