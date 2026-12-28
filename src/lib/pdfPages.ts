/** Page count and page extraction for PDFs (pure JavaScript, no native code). */
import { PDFDocument } from 'pdf-lib';

const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

export async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await load(bytes)).getPageCount();
}

/** A new PDF with only `pages` (1-based, in order) of the source. */
export async function extractPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, pages.map((p) => p - 1));
  copied.forEach((p) => out.addPage(p));
  return out.save({ useObjectStreams: true });
}
/**
 * A new PDF with the source pages in `order` (0-based indices; -1 = a blank page, sized like
 * the other side of its sheet). Used to send pages last first and to pad an odd double-sided
 * document (src/lib/stackOrder.ts pageOrder).
 */
export async function layoutPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const real = order.filter((i) => i >= 0);
  const copied = await out.copyPages(src, real);
  let k = 0;
  order.forEach((i, at) => {
    if (i >= 0) {
      out.addPage(copied[k++]);
      return;
    }
    const partner = order[at % 2 === 1 ? at - 1 : at + 1];
    const size = partner !== undefined && partner >= 0 ? src.getPage(partner).getSize() : { width: 595.28, height: 841.89 };
    out.addPage([size.width, size.height]);
  });
  return out.save({ useObjectStreams: true });
}
