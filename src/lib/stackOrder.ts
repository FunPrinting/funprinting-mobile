/**
 * Per-printer page order rules (same rules as partner-desktop/src/print/stackOrder.js).
 * No React Native imports (tested with node --test).
 *
 * Reverse order (last page first, "LIFO"):
 *   A face-up output tray puts each new sheet on top, so the job is sent last page first for
 *   page 1 to finish on top. A face-down tray (most lasers) already stacks in order; reversing
 *   it makes the stack backwards. Default, in order of trust:
 *     1. what the printer reports (PWG 5100.3 page-delivery-default, PWG 5100.2 output-bin),
 *        when those attributes are on the entry
 *     2. the printer type from its make and model (inkjet: on, laser: off)
 *     3. on (the earlier behaviour, right for the Epson L3250 and most inkjets)
 *   The shop's choice (IppPrinter.reverseOrder) wins.
 *
 * Sheet pairs (pages 1-2, 3-4, ... with a blank back for an odd page count): only when the
 * file is double-sided AND the printer reports two-sided printing (sides-supported).
 *
 * Single-job mode: the phone's raster path already sends a whole file as one job with a
 * colour or grey header per page, so B&W pages are never charged as colour, and the PDF path
 * splits colour runs. There is no single-job setting on the phone.
 */
import type { IppPrinter, PrinterEntry } from './printerModel.ts';

/** Marks a blank page in a page order (same as PwgRasterEncoder.BLANK). */
export const BLANK = -1;

/**
 * The order pages are sent in: 0-based indices of `pages` (default 0..total-1), BLANK for a
 * blank back. Mirrors PwgRasterEncoder.kt pageOrder; keep them in sync.
 *   5 pages single-sided reversed: 5,4,3,2,1   5 pages in sheet pairs reversed: 5,blank,3,4,1,2
 */
export function pageOrder(total: number, opts: { reverse?: boolean; pairs?: boolean } = {}): number[] {
  const n = Math.max(0, Math.floor(total) || 0);
  const pages = Array.from({ length: n }, (_, i) => i);
  if (opts.pairs && n % 2 === 1) pages.push(BLANK);
  if (!opts.reverse) return pages;
  if (!opts.pairs) return pages.reverse();
  const sheets: number[][] = [];
  for (let i = 0; i < pages.length; i += 2) sheets.push(pages.slice(i, i + 2));
  return sheets.reverse().flat();
}

/** True when the order is 0..n-1 with no blanks (the file can be sent as it is). */
export function isNaturalOrder(order: number[]) {
  return order.every((p, i) => p === i);
}

const LASER = /laser|\bhl-l|\bmfc-l|\bdcp-l|\bhl-\d|imageclass|i-sensys|imagerunner|\blbp\d|\bmf\d{3}|ecosys|taskalfa|bizhub|phaser|versalink|workcentre|altalink|\bxpress\b|\bml-\d|\bclp-\d|\bsl-[mc]\d|lexmark|ricoh|\bmp c?\d{4}|aculaser|\bal-[mc]\d/i;
const INKJET = /\bink|inkjet|deskjet|officejet|envy|smart tank|pagewide|photosmart|pixma|maxify|\bg\d{4}\b|ecotank|workforce|expression|stylus|\bepson\s+(l|et-|xp-|wf-)\d|\bmfc-j|\bdcp-j|\bdcp-t|\bmfc-t|\bhl-j/i;

/** 'inkjet' | 'laser' | undefined, from the make and model (the entry's name comes from printer-make-and-model). */
export function printerKind(p: { name?: string; makeAndModel?: string }): 'inkjet' | 'laser' | undefined {
  const text = [p.makeAndModel, p.name].filter(Boolean).join(' ');
  if (!text) return undefined;
  if (LASER.test(text)) return 'laser';
  if (INKJET.test(text)) return 'inkjet';
  return undefined;
}

export type Stacking = { outputBinSupported?: string[]; outputBinDefault?: string; pageDeliveryDefault?: string };

/**
 * Does the phone need to reverse pages, according to what the printer reports? undefined when it doesn't say.
 * page-delivery: same-order-face-up / reverse-order-face-down -> reverse; reverse-order-face-up /
 * same-order-face-down -> don't. output-bin: face-up -> reverse, face-down -> don't.
 */
export function reportedReverse(s: Stacking | undefined): boolean | undefined {
  if (!s) return undefined;
  const delivery = ({ 'same-order-face-up': true, 'reverse-order-face-down': true, 'reverse-order-face-up': false, 'same-order-face-down': false } as Record<string, boolean>)[s.pageDeliveryDefault ?? ''];
  if (delivery !== undefined) return delivery;
  if (s.outputBinDefault === 'face-up') return true;
  if (s.outputBinDefault === 'face-down') return false;
  const bins = s.outputBinSupported ?? [];
  const up = bins.includes('face-up');
  const down = bins.includes('face-down');
  if (up && !down) return true;
  if (down && !up) return false;
  return undefined;
}

export type ReverseSource = 'shop' | 'printer' | 'type' | 'default';

/** The reverse-order default for a printer and why. */
export function reverseOrderDefault(p: IppPrinter): { value: boolean; source: Exclude<ReverseSource, 'shop'> } {
  const reported = reportedReverse(p);
  if (reported !== undefined) return { value: reported, source: 'printer' };
  const kind = printerKind(p);
  if (kind === 'inkjet') return { value: true, source: 'type' };
  if (kind === 'laser') return { value: false, source: 'type' };
  return { value: true, source: 'default' };
}

/** Effective reverse order: the shop's choice, else the default. Only IPP printers are reordered by the app. */
export function reverseOrderFor(p: PrinterEntry): { value: boolean; source: ReverseSource } {
  if (p.kind !== 'ipp') return { value: false, source: 'default' };
  if (typeof p.reverseOrder === 'boolean') return { value: p.reverseOrder, source: 'shop' };
  return reverseOrderDefault(p);
}

/** The printer reports two-sided printing. */
export function printerDuplexes(p: PrinterEntry) {
  return p.kind === 'ipp' && p.sides.some((s) => s.startsWith('two-sided'));
}

/** Sheet-pair order only for a double-sided file on a printer that reports two-sided printing. */
export function usesSheetPairs(sided: 'single' | 'double' | undefined, p: PrinterEntry) {
  return sided === 'double' && printerDuplexes(p);
}

/** What one step of an order is: the summary slip or a file (by index). */
export type StackStep = { kind: 'summary' } | { kind: 'file'; index: number };

/** How a printer's output stacks, for ordering a whole order. */
export type StackMode = 'face-up' | 'face-down' | 'unchanged';

/**
 * face-up / face-down for IPP printers (the app orders their pages); 'unchanged' for AirPrint and
 * the system dialog, whose page order the app doesn't control (files in order, summary last, as before).
 */
export function stackModeFor(p: PrinterEntry | undefined): StackMode {
  if (!p || p.kind !== 'ipp') return 'unchanged';
  return reverseOrderFor(p).value ? 'face-up' : 'face-down';
}

/**
 * The order files and the summary slip are sent in, so the finished stack reads summary, file 1,
 * file 2, ... from the top:
 *  - face-up (reverse order): last file first (each file last page first), summary last.
 *  - face-down: summary first, then the files in order.
 *  - unchanged: files in order, summary last.
 * `remaining` are the file indices still to print; `summary` whether to print the slip.
 */
export function planOrderStack(remaining: number[], mode: StackMode, summary: boolean): StackStep[] {
  const files: StackStep[] = [...remaining].sort((a, b) => a - b).map((index) => ({ kind: 'file', index }));
  const slip: StackStep[] = summary ? [{ kind: 'summary' }] : [];
  if (mode === 'face-up') return [...files.reverse(), ...slip];
  if (mode === 'face-down') return [...slip, ...files];
  return [...files, ...slip];
}
