/**
 * Shop codes and links (pure, tested with node --test).
 *
 * A shop poster's QR encodes https://<web>/s/<code>; the code is also printed under it.
 * Codes are 6 characters from an alphabet without look-alikes (same as the web's
 * src/lib/shops/code.ts). Links from other hosts are refused so a QR code for some other
 * site can never open a FunPrinting order screen.
 */
export const SHOP_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const SHOP_CODE_LENGTH = 6;
const SHOP_CODE_PATTERN = new RegExp(`^[${SHOP_CODE_ALPHABET}]{${SHOP_CODE_LENGTH}}$`);

/** Upper-cases a code; null if it can't be a shop code. */
export function normaliseShopCode(raw: string | null | undefined): string | null {
  const code = String(raw ?? '').trim().toUpperCase();
  return SHOP_CODE_PATTERN.test(code) ? code : null;
}

export type ParsedLink = { kind: 'shop'; code: string } | { kind: 'order'; id: string };

/**
 * Reads a scanned QR value or typed text: a bare code ("ab7k9q"), or an https link on one of
 * `allowedHosts` to /s/<code> or /orders/<id>. Returns null for anything else.
 */
export function parseLink(text: string, allowedHosts: readonly string[]): ParsedLink | null {
  const value = String(text ?? '').trim();
  if (!value) return null;
  const bare = normaliseShopCode(value);
  if (bare) return { kind: 'shop', code: bare };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.host.toLowerCase();
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 2 && parts[0] === 's') {
    const code = normaliseShopCode(decodeURIComponent(parts[1]));
    return code ? { kind: 'shop', code } : null;
  }
  if (parts.length === 2 && parts[0] === 'orders') {
    const id = decodeURIComponent(parts[1]);
    return /^[A-Za-z0-9_-]{4,40}$/.test(id) ? { kind: 'order', id } : null;
  }
  return null;
}

export function parseShopCode(text: string, allowedHosts: readonly string[]): string | null {
  const parsed = parseLink(text, allowedHosts);
  return parsed?.kind === 'shop' ? parsed.code : null;
}
