/**
 * The POST /api/photo-sheet contract and the photo sizes the cropper needs. Mirrors the
 * web's src/lib/photo/contract.ts and the cell sizes of src/lib/photo/layout.ts (keep in
 * sync). Pure: no React Native imports.
 *
 * Request: { product, perSheet, size? (passport only), images: [{ receipt, crop? }] }
 *   passport: exactly 1 image; ID card: [front] or [front, back]; mini prints: 1..perSheet.
 *   crop: source pixels after EXIF orientation and after `rotate`.
 * The response receipt is ordered through /api/checkout with options
 * { product, perSheet, pageSize: 'A4', color: 'color', sided: 'single', copies: sheets }.
 */
export type PhotoProductId = 'passport_photo' | 'id_card_copy' | 'mini_prints';
export type PassportSize = 'passport_35x45' | 'square_51';
export type CropRotation = 0 | 90 | 180 | 270;

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: CropRotation;
}

export interface PhotoSheetRequest {
  product: PhotoProductId;
  perSheet: number;
  size?: PassportSize;
  images: { receipt: string; crop?: CropBox }[];
}

export type PhotoSheetWarning = 'low_resolution';

export interface PhotoSheetResponse {
  success: true;
  receipt: string;
  pages: number;
  sheets: number;
  perSheet: number;
  size?: PassportSize;
  fileName: string;
  /** JPEG data URL of the sheet, 800 px wide. */
  preview: string;
  /** Lowest resolution of any photo on the sheet, at most 300. */
  effectiveDpi: number;
  warnings: PhotoSheetWarning[];
  options: { product: PhotoProductId; perSheet: number; pageSize: 'A4'; color: 'color'; sided: 'single' };
}

export const PHOTO_MAX_SOURCE_BYTES = 20 * 1024 * 1024;
export const PHOTO_MAX_SOURCE_PIXELS = 25_000_000;
export const PHOTO_WARNING_TEXT: Record<PhotoSheetWarning, string> = {
  low_resolution: 'This photo is low resolution and may print blurry',
};

export const PHOTO_PRODUCT_IDS: readonly PhotoProductId[] = ['passport_photo', 'id_card_copy', 'mini_prints'];
export function isPhotoProductId(v: unknown): v is PhotoProductId {
  return typeof v === 'string' && (PHOTO_PRODUCT_IDS as readonly string[]).includes(v);
}

// --- Sizes (from layout.ts) -------------------------------------------------

const A4 = { width: 210, height: 297 };
const MARGIN_MM = 6;
const GAP_MM = 3;

export const PHOTO_SIZES_MM: Record<PassportSize, { width: number; height: number; label: string }> = {
  passport_35x45: { width: 35, height: 45, label: 'Passport 35 × 45 mm' },
  square_51: { width: 51, height: 51, label: 'US visa 51 × 51 mm (2 × 2 in)' },
};
export const ID_CARD_MM = { width: 85.6, height: 54 } as const;

/** Equal cells filling the printable area, as square-ish as possible (layout.ts miniGrid). */
export function miniPrintCell(perSheet: number): { width: number; height: number } {
  if (!Number.isInteger(perSheet) || perSheet < 1 || perSheet > 48) throw new Error('Choose between 1 and 48 prints per sheet');
  const usableW = A4.width - 2 * MARGIN_MM;
  const usableH = A4.height - 2 * MARGIN_MM;
  let best: { cols: number; rows: number; cell: { width: number; height: number } } | null = null;
  for (let cols = 1; cols <= perSheet; cols++) {
    const rows = Math.ceil(perSheet / cols);
    const cell = { width: (usableW - (cols - 1) * GAP_MM) / cols, height: (usableH - (rows - 1) * GAP_MM) / rows };
    if (cell.width <= 0 || cell.height <= 0) continue;
    const empty = cols * rows - perSheet;
    const bestEmpty = best ? best.cols * best.rows - perSheet : Infinity;
    if (!best || empty < bestEmpty || (empty === bestEmpty && Math.min(cell.width, cell.height) > Math.min(best.cell.width, best.cell.height))) {
      best = { cols, rows, cell };
    }
  }
  if (!best) throw new Error('Too many prints for one sheet');
  return best.cell;
}

/** Size of one photo (one card side) in mm: the crop's aspect ratio is width / height. */
export function photoCell(product: PhotoProductId, opts: { perSheet?: number; size?: PassportSize } = {}): { width: number; height: number } {
  if (product === 'mini_prints') return miniPrintCell(opts.perSheet ?? 4);
  if (product === 'id_card_copy') return { width: ID_CARD_MM.width, height: ID_CARD_MM.height };
  const s = PHOTO_SIZES_MM[opts.size ?? 'passport_35x45'];
  return { width: s.width, height: s.height };
}

export function photoAspect(product: PhotoProductId, opts: { perSheet?: number; size?: PassportSize } = {}): number {
  const c = photoCell(product, opts);
  return c.width / c.height;
}

/** How many images the product takes (render.ts checkImageCount). */
export function imageSlots(product: PhotoProductId, perSheet: number): { min: number; max: number; labels: string[] } {
  if (product === 'passport_photo') return { min: 1, max: 1, labels: ['Photo'] };
  if (product === 'id_card_copy') return { min: 1, max: 2, labels: ['Front', 'Back (optional)'] };
  return { min: 1, max: perSheet, labels: Array.from({ length: perSheet }, (_, i) => `Print ${i + 1}`) };
}

// --- Server-side check (render.ts assertCropInside), used to test parity ----

export const ASPECT_TOLERANCE = 0.05;

export function cropIsValid(crop: CropBox, natural: { width: number; height: number }, aspect?: number): boolean {
  if (![0, 90, 180, 270].includes(crop.rotate)) return false;
  const { width, height } = crop.rotate === 90 || crop.rotate === 270 ? { width: natural.height, height: natural.width } : natural;
  const ints = [crop.x, crop.y, crop.width, crop.height].every((n) => Number.isInteger(n));
  if (!ints || crop.x < 0 || crop.y < 0 || crop.width < 1 || crop.height < 1 || crop.x + crop.width > width || crop.y + crop.height > height) return false;
  if (aspect !== undefined && Math.abs(crop.width / crop.height / aspect - 1) > ASPECT_TOLERANCE) return false;
  return true;
}
