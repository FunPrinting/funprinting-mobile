import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { BLANK, isNaturalOrder, pageOrder, planOrderStack, printerKind, reportedReverse, reverseOrderFor, stackModeFor, usesSheetPairs } from '../../src/partner/lib/stackOrder.ts';
import { planSlotRuns } from '../../src/partner/lib/runs.ts';
import { layoutPages } from '../../src/partner/lib/pdfPages.ts';
import { upsertPrinter, type IppPrinter } from '../../src/partner/lib/printerModel.ts';

const epson: IppPrinter = { kind: 'ipp', id: 'e', name: 'EPSON L3250 Series', address: '10.0.0.2', enabled: true, preferredBw: false, formats: ['image/pwg-raster'], sides: ['one-sided'], colorModes: ['color', 'monochrome'], media: ['iso_a4_210x297mm'] };
const laser: IppPrinter = { ...epson, id: 'l', name: 'HP LaserJet Pro M404dn', formats: ['application/pdf'], sides: ['one-sided', 'two-sided-long-edge'], colorModes: ['monochrome'] };
const unknown: IppPrinter = { ...epson, id: 'u', name: 'Printer' };
const human = (order: number[]) => order.map((i) => (i === BLANK ? 'blank' : i + 1));

test('pageOrder totals 1..6, single-sided and sheet pairs, with blank markers', () => {
  const lifoSingle = { 1: [1], 2: [2, 1], 3: [3, 2, 1], 4: [4, 3, 2, 1], 5: [5, 4, 3, 2, 1], 6: [6, 5, 4, 3, 2, 1] } as Record<number, unknown[]>;
  const lifoPairs = { 1: [1, 'blank'], 2: [1, 2], 3: [3, 'blank', 1, 2], 4: [3, 4, 1, 2], 5: [5, 'blank', 3, 4, 1, 2], 6: [5, 6, 3, 4, 1, 2] } as Record<number, unknown[]>;
  for (let n = 1; n <= 6; n++) {
    assert.deepEqual(human(pageOrder(n, { reverse: true })), lifoSingle[n]);
    assert.deepEqual(human(pageOrder(n, { reverse: true, pairs: true })), lifoPairs[n]);
    const natural = Array.from({ length: n }, (_, i) => i + 1);
    assert.deepEqual(human(pageOrder(n)), natural);
    assert.deepEqual(human(pageOrder(n, { pairs: true })), n % 2 ? [...natural, 'blank'] : natural);
  }
  assert.equal(isNaturalOrder(pageOrder(4)), true);
  assert.equal(isNaturalOrder(pageOrder(3, { pairs: true })), false);
});

test('reverse order default: printer report, then type, then on; the shop choice wins', () => {
  assert.deepEqual(reverseOrderFor(epson), { value: true, source: 'type' });
  assert.deepEqual(reverseOrderFor(laser), { value: false, source: 'type' });
  assert.deepEqual(reverseOrderFor(unknown), { value: true, source: 'default' });
  assert.deepEqual(reverseOrderFor({ ...laser, outputBinDefault: 'face-up' }), { value: true, source: 'printer' });
  assert.deepEqual(reverseOrderFor({ ...epson, pageDeliveryDefault: 'same-order-face-down' }), { value: false, source: 'printer' });
  assert.deepEqual(reverseOrderFor({ ...epson, reverseOrder: false }), { value: false, source: 'shop' });
  assert.deepEqual(reverseOrderFor({ kind: 'dialog', id: 'dialog', name: 'System print dialog', enabled: true, preferredBw: false }), { value: false, source: 'default' });
  assert.equal(reportedReverse({ pageDeliveryDefault: 'reverse-order-face-up' }), false);
  assert.equal(reportedReverse({ pageDeliveryDefault: 'same-order-face-up' }), true);
  assert.equal(reportedReverse({ outputBinSupported: ['face-down'] }), false);
  assert.equal(reportedReverse({ outputBinSupported: ['face-up', 'face-down'] }), undefined);
  assert.equal(printerKind({ name: 'Brother MFC-L2710DW series' }), 'laser');
  assert.equal(printerKind({ name: 'HP DeskJet 2700 series' }), 'inkjet');
});

test('an unset reverseOrder stays unset when the printer is found again (so the default applies)', () => {
  const list = upsertPrinter([epson], { ...epson, address: '10.0.0.9' });
  assert.equal((list[0] as IppPrinter).reverseOrder, undefined);
  assert.equal(reverseOrderFor(list[0]).value, true);
});

test('sheet pairs only when the file is double-sided and the printer reports two-sided printing', () => {
  assert.equal(usesSheetPairs('double', laser), true);
  assert.equal(usesSheetPairs('double', epson), false); // Epson L3250: no automatic duplex
  assert.equal(usesSheetPairs('double', { ...epson, sides: [] }), false);
  assert.equal(usesSheetPairs('single', laser), false);
});

test('colorPages are remapped after reversal (PDF path runs)', () => {
  const order = pageOrder(5, { reverse: true });
  const runs = planSlotRuns({ slots: order.map((i) => (i === BLANK ? null : i + 1)), colour: 'mixed', colorPages: [1, 4], pairs: false, copies: 1 });
  // Printed positions: p5 p4 p3 p2 p1 → colour at positions 2 and 5
  assert.deepEqual(runs.map((r) => `${r.colour}:${r.pages.join(',')}`), ['bw:1', 'color:2', 'bw:3,4', 'color:5']);
  const paired = pageOrder(5, { reverse: true, pairs: true }); // 5,blank,3,4,1,2
  const runs2 = planSlotRuns({ slots: paired.map((i) => (i === BLANK ? null : i + 1)), colour: 'mixed', colorPages: [5], pairs: true, copies: 2 });
  assert.deepEqual(runs2.map((r) => `${r.colour}:${r.pages.join(',')}x${r.copies}`), ['color:1,2x1', 'bw:3,4,5,6x1', 'color:1,2x1', 'bw:3,4,5,6x1']);
});

test('layoutPages writes pages in order with real blank pages', async () => {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 3; i++) doc.addPage([100 + i, 400]).drawText(`p${i}`, { x: 10, y: 10 });
  const out = await PDFDocument.load(await layoutPages(await doc.save(), pageOrder(3, { reverse: true, pairs: true })));
  assert.deepEqual(
    out.getPages().map((p) => (p.node.Contents() ? `p${Math.round(p.getWidth()) - 100}` : 'blank')),
    ['p3', 'blank', 'p1', 'p2']
  );
  assert.equal(Math.round(out.getPage(1).getWidth()), 103); // blank back sized like its front
});

test('whole order: face-up = files last first then summary on top; face-down = summary first', () => {
  const show = (steps: ReturnType<typeof planOrderStack>) => steps.map((s) => (s.kind === 'summary' ? 'S' : s.index));
  assert.deepEqual(show(planOrderStack([0, 1, 2], 'face-up', true)), [2, 1, 0, 'S']);
  assert.deepEqual(show(planOrderStack([0, 1, 2], 'face-down', true)), ['S', 0, 1, 2]);
  assert.deepEqual(show(planOrderStack([0, 1, 2], 'unchanged', true)), [0, 1, 2, 'S']);
  assert.deepEqual(show(planOrderStack([2, 1], 'face-up', false)), [2, 1]);
  assert.equal(stackModeFor(epson), 'face-up');
  assert.equal(stackModeFor(laser), 'face-down');
  assert.equal(stackModeFor(undefined), 'unchanged');
});
