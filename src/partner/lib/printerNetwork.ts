/**
 * "This phone isn't on the printer's Wi-Fi": recognising it in errors from the native printer
 * module. No React Native imports (tested with node --test, test/partner/printerNetwork.test.ts).
 *
 * The native module (modules/printer-discovery PrinterRoutes.kt) opens printer connections on
 * the Wi-Fi the printer is on and rejects with PRINTER_NETWORK_MISSING when the phone is on no
 * such network. Older app builds (this JavaScript also reaches them as an OTA update) let
 * Android send printer traffic over mobile data when the Wi-Fi has no internet; their errors
 * look like "failed to connect to /192.168.223.1 (port 631) from /10.116.97.131 (port 40418)
 * after 10000ms": the phone's own address is not on the printer's network.
 */

export const WRONG_NETWORK_MESSAGE =
  "This phone isn't on the printer's Wi-Fi. Connect to the printer's Wi-Fi (DIRECT-…) or the shop Wi-Fi. Mobile data can stay on.";

/** Shown in printer settings (Android). */
export const STAY_CONNECTED_TIP =
  'Printing over the printer\'s own Wi-Fi (DIRECT-…): when Android says this Wi-Fi has no internet, choose "Keep Wi-Fi connection" or "Stay connected". Mobile data can stay on.';

/** Codes whose message may carry the connection's addresses (the connect or TLS step failed). */
const CONNECT_CODES = new Set(['TLS_FAILED', 'PRINTER_UNREACHABLE']);

export type ConnectAddresses = { printer: string; source: string };

/** The printer and local addresses of a "failed to connect to /a (port n) from /b (port m)" message. */
export function connectAddresses(message: string): ConnectAddresses | null {
  const m = /failed to connect to\s+[^\s/]*\/([0-9a-f.:%\w]+)\s+\(port \d+\)\s+from\s+[^\s/]*\/([0-9a-f.:%\w]+)\s+\(port/i.exec(message);
  if (!m) return null;
  return { printer: m[1].split('%')[0].toLowerCase(), source: m[2].split('%')[0].toLowerCase() };
}

function ipv4(a: string): number[] | null {
  const parts = a.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

/** 8 groups of an IPv6 address (IPv4-mapped tail allowed), or null. */
function ipv6(a: string): number[] | null {
  if (!a.includes(':')) return null;
  let text = a;
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  let extra: number[] = [];
  if (tail) {
    const v4 = ipv4(tail[1]);
    if (!v4) return null;
    extra = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    text = text.slice(0, -tail[1].length) + '0:0';
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const group = (s: string) => (s === '' ? [] : s.split(':'));
  const head = group(halves[0]);
  const rest = halves.length === 2 ? group(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (all.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const groups = all.map((g) => parseInt(g, 16));
  if (extra.length) groups.splice(6, 2, ...extra);
  return groups;
}

/** ::ffff:a.b.c.d -> a.b.c.d */
function unmapped(groups: number[]): number[] | null {
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
  }
  return null;
}

/**
 * Same local network, judged without knowing the real prefix: IPv4 /24 (home and shop
 * routers, Wi-Fi Direct printers), IPv6 /64. Null when an address can't be read.
 */
export function sameSubnet(a: string, b: string): boolean | null {
  const v4 = (s: string) => ipv4(s) ?? (ipv6(s) ? unmapped(ipv6(s)!) : null);
  const a4 = v4(a);
  const b4 = v4(b);
  if (a4 && b4) return a4[0] === b4[0] && a4[1] === b4[1] && a4[2] === b4[2];
  const a6 = ipv6(a);
  const b6 = ipv6(b);
  if (a6 && b6 && !a4 && !b4) return a6.slice(0, 4).every((g, i) => g === b6[i]);
  if ((a4 || a6) && (b4 || b6)) return false; // IPv4 vs IPv6
  return null;
}

function codeOf(err: unknown): string | undefined {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') return (err as { message: string }).message;
  return String(err ?? '');
}

/**
 * PRINTER_NETWORK_MISSING, or a failed connect / TLS step whose local address ("from /x") is
 * not on the printer's subnet (the connection left over mobile data or another network).
 */
export function isWrongNetwork(err: unknown): boolean {
  const code = codeOf(err);
  if (code === 'PRINTER_NETWORK_MISSING') return true;
  if (code !== undefined && !CONNECT_CODES.has(code)) return false;
  const addrs = connectAddresses(messageOf(err));
  if (!addrs) return false;
  return sameSubnet(addrs.printer, addrs.source) === false;
}
