/** Parity with the web's src/lib/photo/__tests__/cropMath.test.ts and layout.test.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampView, cropDpi, initialView, MAX_ZOOM, panView, rotateView, viewToCrop, zoomView } from '../../src/customer/lib/cropMath.ts';
import { cropIsValid, miniPrintCell, photoAspect, photoCell } from '../../src/customer/lib/photoContract.ts';

const natural = { width: 4000, height: 3000 };
const aspect = 35 / 45;

test('starts with the largest centred crop of the photo shape', () => {
  const crop = viewToCrop(initialView(natural), natural, aspect);
  assert.deepEqual(crop, { x: 833, y: 0, width: 2333, height: 3000, rotate: 0 });
  assert.ok(cropIsValid(crop, natural, aspect));
});

test('zoom and pan stay inside the image', () => {
  let v = zoomView(initialView(natural), natural, aspect, 2);
  v = panView(v, natural, aspect, 10_000, 10_000, 300);
  const crop = viewToCrop(v, natural, aspect);
  assert.equal(crop.x, 0);
  assert.equal(crop.y, 0);
  assert.equal(crop.height, 1500);
  assert.equal(clampView({ ...v, zoom: 99 }, natural, aspect).zoom, MAX_ZOOM);
  assert.ok(cropIsValid(crop, natural, aspect));
});

test('rotation swaps the image size and keeps the crop valid for the server', () => {
  let v = initialView(natural);
  for (const expected of [90, 180, 270, 0]) {
    v = rotateView(v, natural, aspect, 1);
    assert.equal(v.rotate, expected);
    assert.ok(cropIsValid(viewToCrop(v, natural, aspect), natural, aspect));
  }
  const quarter = viewToCrop(rotateView(initialView(natural), natural, aspect, -1), natural, aspect);
  assert.equal(quarter.rotate, 270);
  // Rotated image is 3000 × 4000: the full width fits
  assert.equal(quarter.width, 3000);
});

test('fixed vectors: pan, zoom and rotate', () => {
  // Drag left by 100 px in a 300 px frame at zoom 1: 2333.33 / 300 source px per screen px
  const panned = viewToCrop(panView(initialView(natural), natural, aspect, -100, 0, 300), natural, aspect);
  assert.deepEqual(panned, { x: 1611, y: 0, width: 2333, height: 3000, rotate: 0 });
  const zoomed = viewToCrop(zoomView(initialView(natural), natural, aspect, 3), natural, aspect);
  assert.deepEqual(zoomed, { x: 1611, y: 1000, width: 778, height: 1000, rotate: 0 });
  const turned = viewToCrop(rotateView(initialView(natural), natural, aspect, 1), natural, aspect);
  assert.deepEqual(turned, { x: 0, y: 71, width: 3000, height: 3857, rotate: 90 });
  // The point at the centre stays at the centre through a turn
  const v = rotateView({ cx: 1000, cy: 1500, zoom: 4, rotate: 0 }, natural, aspect, 1);
  assert.deepEqual({ cx: v.cx, cy: v.cy, rotate: v.rotate }, { cx: 1500, cy: 1000, rotate: 90 });
});

test('a non-finite zoom resets to 1 and the crop stays inside small images', () => {
  assert.equal(clampView({ cx: 0, cy: 0, zoom: NaN, rotate: 0 }, natural, aspect).zoom, 1);
  const tiny = { width: 10, height: 10 };
  const crop = viewToCrop(initialView(tiny), tiny, aspect);
  assert.ok(cropIsValid(crop, tiny));
});

test('print resolution of a crop', () => {
  assert.equal(cropDpi({ width: 413 }, 35), 299);
  assert.equal(cropDpi({ width: 2333 }, 35), 1693);
});

test('photo sizes match the web layout', () => {
  assert.deepEqual(photoCell('passport_photo'), { width: 35, height: 45 });
  assert.deepEqual(photoCell('passport_photo', { size: 'square_51' }), { width: 51, height: 51 });
  assert.deepEqual(photoCell('id_card_copy'), { width: 85.6, height: 54 });
  // A4 minus 6 mm margins, 3 mm gaps: 2 → 1 × 2, 4 → 2 × 2, 6 → 2 × 3
  assert.deepEqual(miniPrintCell(2), { width: 198, height: 141 });
  assert.deepEqual(miniPrintCell(4), { width: 97.5, height: 141 });
  assert.deepEqual(miniPrintCell(6), { width: 97.5, height: 93 });
  assert.equal(photoAspect('mini_prints', { perSheet: 6 }), 97.5 / 93);
});
