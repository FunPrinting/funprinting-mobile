import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CERT_CHANGED_MESSAGE, PrinterError, isCertChanged, isUnsupported, mayHavePrinted, securityLabel, securityOf, shortFingerprint, toPrinterError } from '../../src/partner/lib/printerTrust.ts';

const coded = (code: string, message = 'x') => Object.assign(new Error(message), { code });

test('CERT_CHANGED from the native module becomes the message for the shop, keeping its code', () => {
  const err = toPrinterError(coded('CERT_CHANGED', 'printer certificate changed'));
  assert.ok(err instanceof PrinterError);
  assert.equal(err.code, 'CERT_CHANGED');
  assert.equal(err.message, CERT_CHANGED_MESSAGE);
  assert.match(err.message, /tap Trust again in Printer settings/);
  // already mapped errors are recognised again (e.g. after passing through printFile)
  assert.equal(isCertChanged(err), true);
  assert.equal(isCertChanged(new Error('printer certificate changed')), true);
  assert.equal(isCertChanged(coded('PRINTER_UNREACHABLE')), false);
});

test('other errors keep their message and code', () => {
  const err = toPrinterError(coded('PRINTER_UNREACHABLE', 'Printer not reachable (refused)'));
  assert.equal(err.code, 'PRINTER_UNREACHABLE');
  assert.equal(err.message, 'Printer not reachable (refused)');
  assert.equal(toPrinterError('boom').message, 'boom');
  assert.equal(toPrinterError('boom').code, undefined);
});

test('a job that may have reached the printer is not sent again automatically', () => {
  for (const code of ['SEND_INTERRUPTED', 'PRINTER_STALLED', 'NO_RESPONSE']) assert.equal(mayHavePrinted(coded(code)), true, code);
  for (const code of ['PRINTER_UNREACHABLE', 'TLS_FAILED', 'CERT_CHANGED', 'PRINTER_REJECTED']) assert.equal(mayHavePrinted(coded(code)), false, code);
  assert.equal(mayHavePrinted(new Error('no code')), false);
});

test('UNSUPPORTED (iOS stubs) is recognised', () => {
  assert.equal(isUnsupported(coded('UNSUPPORTED')), true);
  assert.equal(isUnsupported(coded('PRINTER_UNREACHABLE')), false);
  assert.equal(isUnsupported(null), false);
});

test('security label: what the probe found, else the address scheme', () => {
  assert.equal(securityOf({ address: 'ipps://192.168.1.9:631/ipp/print' }), 'encrypted');
  assert.equal(securityOf({ address: 'https://192.168.1.9:631/ipp/print' }), 'encrypted');
  assert.equal(securityOf({ address: 'ipp://192.168.1.9:631/ipp/print' }), 'not-encrypted');
  assert.equal(securityOf({ address: 'ipp://192.168.1.9:631/ipp/print', security: 'encrypted' }), 'encrypted');
  assert.equal(securityLabel('encrypted'), 'Encrypted');
  assert.equal(securityLabel('not-encrypted'), 'Not encrypted');
});

test('short fingerprint shows the first 8 bytes', () => {
  assert.equal(shortFingerprint('ab'.repeat(32)), 'AB:AB:AB:AB:AB:AB:AB:AB');
  assert.equal(shortFingerprint('AB:CD:EF:01:23:45:67:89:AA'), 'AB:CD:EF:01:23:45:67:89');
  assert.equal(shortFingerprint(undefined), '');
});
