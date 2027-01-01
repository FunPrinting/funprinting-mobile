import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAY_CONNECTED_TIP, WRONG_NETWORK_MESSAGE, connectAddresses, isWrongNetwork, sameSubnet } from '../../src/partner/lib/printerNetwork.ts';
import { toPrinterError } from '../../src/partner/lib/printerTrust.ts';

const coded = (code: string, message = 'x') => Object.assign(new Error(message), { code });

// The error seen with an Epson L3250 on its own Wi-Fi Direct network while mobile data was on
const EPSON_OVER_MOBILE_DATA =
  'Could not open an encrypted connection to the printer (failed to connect to /192.168.223.1 (port 631) from /10.116.97.131 (port 40418) after 10000ms)';

test('PRINTER_NETWORK_MISSING from the native module: the Wi-Fi message, code kept', () => {
  const err = toPrinterError(coded('PRINTER_NETWORK_MISSING', "This phone isn't on the printer's Wi-Fi"));
  assert.equal(err.code, 'PRINTER_NETWORK_MISSING');
  assert.equal(err.message, WRONG_NETWORK_MESSAGE);
  assert.match(err.message, /Connect to the printer's Wi-Fi \(DIRECT-…\) or the shop Wi-Fi\. Mobile data can stay on\./);
});

test('a TLS timeout that left over mobile data reads as "not on the printer\'s Wi-Fi"', () => {
  assert.equal(isWrongNetwork(coded('TLS_FAILED', EPSON_OVER_MOBILE_DATA)), true);
  const err = toPrinterError(coded('TLS_FAILED', EPSON_OVER_MOBILE_DATA));
  assert.equal(err.message, WRONG_NETWORK_MESSAGE);
  assert.equal(err.code, 'PRINTER_NETWORK_MISSING');
});

test('the same for a plain connect failure, and for a host name before the address', () => {
  const msg = 'Printer not reachable (failed to connect to EPSON1234.local/192.168.223.1 (port 631) from /10.116.97.131 (port 5000) after 5000ms)';
  assert.equal(isWrongNetwork(coded('PRINTER_UNREACHABLE', msg)), true);
  // the JavaScript-side wrapper (no code) still carries the native text
  assert.equal(isWrongNetwork(new Error(`Printer not reachable (${msg}).`)), true);
});

test('a timeout from the printer\'s own subnet keeps its message (the phone is on the right Wi-Fi)', () => {
  const msg = 'Could not open an encrypted connection to the printer (failed to connect to /192.168.223.1 (port 631) from /192.168.223.45 (port 40418) after 10000ms)';
  assert.equal(isWrongNetwork(coded('TLS_FAILED', msg)), false);
  assert.equal(toPrinterError(coded('TLS_FAILED', msg)).message, msg);
  assert.equal(toPrinterError(coded('TLS_FAILED', msg)).code, 'TLS_FAILED');
});

test('the phone on the shop Wi-Fi, the printer on its Wi-Fi Direct network: wrong network', () => {
  const msg = 'failed to connect to /192.168.223.1 (port 631) from /192.168.1.23 (port 40418) after 10000ms';
  assert.equal(isWrongNetwork(coded('TLS_FAILED', msg)), true);
});

test('other errors and messages without addresses are left alone', () => {
  assert.equal(isWrongNetwork(coded('TLS_FAILED', 'Handshake failed')), false);
  assert.equal(isWrongNetwork(coded('PRINTER_UNREACHABLE', 'Printer not reachable (ECONNREFUSED)')), false);
  // codes that are not about connecting never count, whatever the message says
  assert.equal(isWrongNetwork(coded('NO_RESPONSE', EPSON_OVER_MOBILE_DATA)), false);
  assert.equal(isWrongNetwork(coded('CERT_CHANGED', EPSON_OVER_MOBILE_DATA)), false);
  assert.equal(isWrongNetwork(null), false);
  assert.equal(isWrongNetwork('boom'), false);
});

test('addresses of the connect message', () => {
  assert.deepEqual(connectAddresses(EPSON_OVER_MOBILE_DATA), { printer: '192.168.223.1', source: '10.116.97.131' });
  assert.deepEqual(connectAddresses('failed to connect to /fe80::1%wlan0 (port 631) from /2409:4050::5 (port 1) after 1ms'), {
    printer: 'fe80::1',
    source: '2409:4050::5',
  });
  assert.equal(connectAddresses('Connection refused'), null);
});

test('subnets: IPv4 /24, IPv6 /64, IPv4-mapped, mixed families', () => {
  assert.equal(sameSubnet('192.168.223.1', '192.168.223.200'), true);
  assert.equal(sameSubnet('192.168.223.1', '192.168.1.5'), false);
  assert.equal(sameSubnet('192.168.223.1', '10.116.97.131'), false);
  assert.equal(sameSubnet('fe80::1', 'fe80::abcd:1234'), true);
  assert.equal(sameSubnet('fd00:1:2:3::5', 'fd00:1:2:4::5'), false);
  assert.equal(sameSubnet('::ffff:192.168.223.1', '192.168.223.9'), true);
  assert.equal(sameSubnet('fe80::1', '10.116.97.131'), false);
  assert.equal(sameSubnet('printer.local', '10.0.0.1'), null);
  assert.equal(sameSubnet('1.2.3', '1.2.3.4'), null);
});

test('the printer settings tip names the Android choice', () => {
  assert.match(STAY_CONNECTED_TIP, /"Keep Wi-Fi connection" or "Stay connected"/);
});
