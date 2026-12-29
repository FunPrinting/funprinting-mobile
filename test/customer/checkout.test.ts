import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCheckoutBody, CheckoutInputError, fileOptions, fileProblem, parcelWeightKg, parsePageRange, type DocumentFile, type PhotoSheetFile } from '../../src/customer/lib/checkout.ts';
import { selectionMode, toggleProduct, type CatalogProduct } from '../../src/customer/lib/catalog.ts';

const PARTNER = '64b7f0c2a1b2c3d4e5f60718';
const SHOP = '64b7f0c2a1b2c3d4e5f60719';
const customer = { name: 'Asha', phone: '+91 98765 43210', email: 'asha@example.com' };
const pickup = { type: 'pickup' as const, partnerId: PARTNER, shopId: SHOP };

const doc = (o: Partial<DocumentFile> = {}): DocumentFile => ({
  kind: 'document',
  receipt: 'receipt-0123456789',
  name: 'notes.pdf',
  pages: 10,
  pageSize: 'A4',
  color: 'bw',
  sided: 'single',
  copies: 1,
  finishing: 'none',
  ...o,
});

const photo = (o: Partial<PhotoSheetFile> = {}): PhotoSheetFile => ({
  kind: 'photo',
  receipt: 'receipt-sheet-0123456789',
  name: 'Passport photos (8 per sheet).pdf',
  product: 'passport_photo',
  perSheet: 8,
  copies: 2,
  ...o,
});

const build = (files: any[], extra: Partial<Parameters<typeof buildCheckoutBody>[0]> = {}) =>
  buildCheckoutBody({ idempotencyKey: 'key-12345678', customer, files, delivery: pickup, paymentMethod: 'online', ...extra });

test('A4, A3 and Legal documents send the matching print product and page size', () => {
  for (const [pageSize, product] of [['A4', 'print_a4'], ['A3', 'print_a3'], ['Legal', 'print_legal']] as const) {
    assert.deepEqual(fileOptions(doc({ pageSize })), { receipt: 'receipt-0123456789', product, pageSize, color: 'bw', sided: 'single', copies: 1, service: 'service' });
  }
});

test('colour, mixed colour pages and double-sided', () => {
  assert.equal(fileOptions(doc({ color: 'color', sided: 'double' })).color, 'color');
  const mixed = fileOptions(doc({ color: 'mixed', colorInput: '1-3, 7, 9-' }));
  assert.deepEqual(mixed.colorPages, [1, 2, 3, 7, 9, 10]);
  assert.equal(fileOptions(doc({ color: 'bw', colorInput: '1-3' })).colorPages, undefined);
});

test('binding, plastic file and lamination', () => {
  const bound = fileOptions(doc({ finishing: 'binding', bindingType: 'spiral', lamination: true }));
  assert.equal(bound.service, 'binding');
  assert.equal(bound.bindingType, 'spiral');
  assert.equal(bound.lamination, true);
  assert.equal(bound.plasticFile, undefined);
  const filed = fileOptions(doc({ finishing: 'file' }));
  assert.equal(filed.service, 'file');
  assert.equal(filed.plasticFile, true);
  assert.equal(filed.bindingType, undefined);
});

test('photo products send product, perSheet and the fixed sheet options; copies = sheets', () => {
  for (const [product, perSheet] of [['passport_photo', 8], ['id_card_copy', 2], ['mini_prints', 4]] as const) {
    assert.deepEqual(fileOptions(photo({ product, perSheet, copies: 3 })), {
      receipt: 'receipt-sheet-0123456789',
      product,
      perSheet,
      pageSize: 'A4',
      color: 'color',
      sided: 'single',
      copies: 3,
    });
  }
});

test('full body for pickup with a slot, online payment', () => {
  const body = build([doc(), photo()], {
    delivery: { ...pickup, slot: { date: '2026-12-29', slotId: 'morning', label: 'Morning', startTime: '10:00', endTime: '12:00' } },
  });
  assert.deepEqual(body.customerInfo, { name: 'Asha', phone: '+91 98765 43210', email: 'asha@example.com' });
  assert.equal(body.files.length, 2);
  assert.deepEqual(body.delivery, {
    type: 'pickup',
    partnerId: PARTNER,
    shopId: SHOP,
    scheduledSlot: { date: '2026-12-29', slotId: 'morning', label: 'Morning', startTime: '10:00', endTime: '12:00', target: 'store' },
  });
  assert.equal(body.paymentMethod, 'online');
});

test('pickup point slot targets the pickup point; COD only for pickup', () => {
  const body = build([doc()], { paymentMethod: 'cod', delivery: { ...pickup, pickupPoint: 'College gate', slot: { date: '2026-12-30', slotId: 'p1' } } });
  assert.equal(body.delivery.type, 'pickup');
  assert.equal((body.delivery as any).partnerDeliveryPoint, 'College gate');
  assert.equal((body.delivery as any).scheduledSlot.target, 'pickup_point');
  assert.equal(body.paymentMethod, 'cod');
  const delivery = { type: 'delivery' as const, partnerId: PARTNER, speed: 'standard' as const, recipientName: 'Asha', recipientPhone: '9876543210', address: '1 MG Road', city: 'Pune', state: 'MH', pinCode: '411001' };
  assert.throws(() => build([doc()], { paymentMethod: 'cod', delivery }), CheckoutInputError);
});

test('home delivery body and address checks', () => {
  const delivery = { type: 'delivery' as const, partnerId: PARTNER, shopId: SHOP, speed: 'shop' as const, recipientName: ' Asha ', recipientPhone: '9876543210', address: '1 MG Road', landmark: ' ', city: 'Pune', state: 'MH', pinCode: '411001', location: { lat: 18.5, lng: 73.8 } };
  assert.deepEqual(build([doc()], { delivery }).delivery, {
    type: 'delivery',
    partnerId: PARTNER,
    shopId: SHOP,
    speed: 'shop',
    recipientName: 'Asha',
    recipientPhone: '9876543210',
    address: '1 MG Road',
    city: 'Pune',
    state: 'MH',
    pinCode: '411001',
    location: { lat: 18.5, lng: 73.8 },
  });
  assert.throws(() => build([doc()], { delivery: { ...delivery, pinCode: '011001' } }), /pincode/);
  assert.throws(() => build([doc()], { delivery: { ...delivery, city: '' } }), /address/);
});

test('invalid input is refused before sending', () => {
  assert.throws(() => build([]), /at least one file/);
  assert.throws(() => build([doc({ copies: 0 })]), /Copies/);
  assert.throws(() => build([doc({ receipt: '' })]), /uploading/);
  assert.throws(() => build([doc({ color: 'mixed', colorInput: '' })]), /colour/);
  assert.throws(() => build([doc({ color: 'mixed', colorInput: '1-10' })]), /choose Colour/);
  assert.throws(() => build([doc({ finishing: 'binding' })]), /binding type/);
  assert.throws(() => build([doc()], { customer: { ...customer, phone: '12' } }), /phone/);
  assert.throws(() => build([doc()], { delivery: { ...pickup, partnerId: 'nope' } }), /print shop/);
  assert.throws(() => build([doc()], { idempotencyKey: 'short' }));
});

test('page ranges and parcel weight follow the web', () => {
  assert.deepEqual(parsePageRange('3-1', 5).errors.length, 1);
  assert.deepEqual(parsePageRange('2, 2, 9', 5), { pages: [2], errors: [], warnings: ['Page 9 doesn’t exist (the document has 5 pages)'] });
  assert.equal(fileProblem(doc()), null);
  // 10 pages × 2 copies × 5 g + 10 g = 110 g → 0.11 kg
  assert.equal(parcelWeightKg([doc({ copies: 2 })]), 0.11);
  assert.equal(parcelWeightKg([]), 0.1);
});

const P = (id: string, category: CatalogProduct['category']): CatalogProduct => ({ id: id as any, label: id, description: '', unit: 'page', category, icon: 'FileText', fromPrice: 1, options: [] });
const products = [P('print_a4', 'document'), P('print_a3', 'document'), P('binding_spiral', 'finishing'), P('binding_staple', 'finishing'), P('lamination', 'finishing'), P('plastic_file', 'finishing'), P('passport_photo', 'photo'), P('mini_prints', 'photo')];

test('shop selection: one print size or one photo product, finishing only with documents', () => {
  let s = toggleProduct([], 'print_a4', products);
  s = toggleProduct(s, 'binding_spiral', products);
  s = toggleProduct(s, 'lamination', products);
  assert.deepEqual(s, ['print_a4', 'binding_spiral', 'lamination']);
  s = toggleProduct(s, 'print_a3', products);
  assert.deepEqual(s, ['binding_spiral', 'lamination', 'print_a3']);
  s = toggleProduct(s, 'binding_staple', products);
  assert.deepEqual(s, ['lamination', 'print_a3', 'binding_staple']);
  s = toggleProduct(s, 'plastic_file', products);
  assert.deepEqual(s, ['lamination', 'print_a3', 'plastic_file']);
  assert.deepEqual(selectionMode(s, products), { kind: 'documents', printProduct: 'print_a3' });
  s = toggleProduct(s, 'passport_photo', products);
  assert.deepEqual(s, ['passport_photo']);
  assert.deepEqual(selectionMode(s, products), { kind: 'photo', product: 'passport_photo' });
  s = toggleProduct(s, 'lamination', products);
  assert.deepEqual(s, ['lamination']);
  // Finishing alone prints on the first paper size
  assert.deepEqual(selectionMode(s, products), { kind: 'documents', printProduct: 'print_a4' });
  assert.equal(selectionMode([], products).kind, 'none');
});
