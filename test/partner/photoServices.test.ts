import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHOTO_PRICE_ERROR,
  PHOTO_SERVICES,
  parsePhotoForm,
  parsePhotoPrice,
  photoPayload,
  validatePhotoForm,
  type PhotoForm,
} from '../../src/partner/lib/photoServices.ts';

const off: PhotoForm = {
  passport: { enabled: false, price: '' },
  idCard: { enabled: false, price: '' },
  miniPrints: { enabled: false, price: '' },
};

test('the three photo services, with the texts the Shop tab shows', () => {
  assert.deepEqual(
    PHOTO_SERVICES.map((s) => [s.key, s.priceKey, s.title, s.subtitle]),
    [
      ['passport', 'passportSheet', 'Passport photos', '4, 6 or 8 photos on one sheet of photo paper'],
      ['idCard', 'idCardSheet', 'ID card copy', 'Front and back of an ID card on one sheet (1, 2 or 4 cards)'],
      ['miniPrints', 'miniPrintSheet', 'Mini prints', 'Small photo prints, 2, 4 or 6 on one sheet'],
    ]
  );
});

test('parsePhotoPrice accepts 0 to 100000, rejects the rest', () => {
  assert.equal(parsePhotoPrice('0'), 0);
  assert.equal(parsePhotoPrice(' 40 '), 40);
  assert.equal(parsePhotoPrice('12.5'), 12.5);
  assert.equal(parsePhotoPrice('100000'), 100000);
  for (const bad of ['', '  ', '-1', 'abc', '1e3', '100000.5', '100001', '5,0', '.5', 'NaN', 'Infinity']) {
    assert.equal(parsePhotoPrice(bad), null, bad);
  }
});

test('parsePhotoForm: old shop without photo fields starts off with empty prices', () => {
  assert.deepEqual(parsePhotoForm({}), off);
  assert.deepEqual(parsePhotoForm(null), off);
  assert.deepEqual(parsePhotoForm({ servicesOffered: {}, pricing: {} }), off);
});

test('parsePhotoForm: reads switches and the server prices (including server defaults)', () => {
  const form = parsePhotoForm({
    servicesOffered: { photo: { passport: true, idCard: false, miniPrints: true } },
    pricing: { photo: { passportSheet: 40, idCardSheet: 0, miniPrintSheet: 25.5 } },
  });
  assert.deepEqual(form, {
    passport: { enabled: true, price: '40' },
    idCard: { enabled: false, price: '0' },
    miniPrints: { enabled: true, price: '25.5' },
  });
});

test('parsePhotoForm: ignores wrong types', () => {
  const form = parsePhotoForm({
    servicesOffered: { photo: { passport: 'yes', idCard: 1 } },
    pricing: { photo: { passportSheet: '40', idCardSheet: -3, miniPrintSheet: NaN } },
  });
  assert.deepEqual(form, off);
});

test('validatePhotoForm: enabled needs a price; off is not checked', () => {
  assert.deepEqual(validatePhotoForm(off), {});
  assert.deepEqual(validatePhotoForm({ ...off, idCard: { enabled: false, price: 'abc' } }), {});
  assert.deepEqual(
    validatePhotoForm({
      passport: { enabled: true, price: '' },
      idCard: { enabled: true, price: '0' },
      miniPrints: { enabled: true, price: '-2' },
    }),
    { passport: PHOTO_PRICE_ERROR, miniPrints: PHOTO_PRICE_ERROR }
  );
});

test('photoPayload: all switches, valid prices only', () => {
  assert.deepEqual(
    photoPayload({
      passport: { enabled: true, price: '40' },
      idCard: { enabled: false, price: '' },
      miniPrints: { enabled: false, price: '30' },
    }),
    {
      servicesOffered: { photo: { passport: true, idCard: false, miniPrints: false } },
      pricing: { photo: { passportSheet: 40, miniPrintSheet: 30 } },
    }
  );
  assert.deepEqual(photoPayload(off), {
    servicesOffered: { photo: { passport: false, idCard: false, miniPrints: false } },
    pricing: { photo: {} },
  });
});

test('round trip: a saved form parses back to the same form', () => {
  const form: PhotoForm = {
    passport: { enabled: true, price: '40' },
    idCard: { enabled: true, price: '0' },
    miniPrints: { enabled: false, price: '30' },
  };
  assert.deepEqual(parsePhotoForm(photoPayload(form)), form);
});
