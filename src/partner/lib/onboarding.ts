/**
 * Partner onboarding in the app: register a shop after sign-in says not_a_partner, then optionally add payout
 * details (UPI or bank). Pure, no React Native imports (tested with node --test); onboardingClient.ts does the I/O.
 *
 * Server (FunPrinting-Web):
 * - Sign-in, no shop:     403 { code: 'not_a_partner', applyUrl, onboardingToken?, email, name }
 * - POST /api/partner/register  Authorization: Bearer <onboardingToken>
 *     { shopName, ownerName, phone, address: { line1, line2?, city, state, pincode }, location?: { lat, lng } }
 *     201 { success, session }   (session = the partner sign-in success body)
 *     400 invalid (field?) · 401 invalid_token · 409 already_partner
 * - GET/POST /api/partner/payout  (partner auth)  { payout: null | PayoutInfo }
 *     POST { method: 'upi', vpa, beneficiaryName } | { method: 'bank_account', accountNumber, confirmAccountNumber, ifsc, beneficiaryName }
 *     400 invalid_payout (field?) · 422 payout_rejected · 503 payouts_unavailable · 429
 *
 * Raw payout values (VPA, account number, IFSC) are only ever put in a request body; the app keeps and shows
 * nothing but the server's masked `display`.
 */

export const REGISTER_PATH = '/api/partner/register';
export const PAYOUT_PATH = '/api/partner/payout';

// ── not_a_partner ───────────────────────────────────────────────────────

/** What the register flow needs from a not_a_partner answer. Kept in memory only. */
export type OnboardingTicket = { token: string; email: string; name: string | null };

/** The 403 not_a_partner body → a ticket, or null when the server sent no onboarding token (older server: use the website). */
export function parseNotAPartner(data: unknown): OnboardingTicket | null {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  if (!d || d.code !== 'not_a_partner') return null;
  const token = typeof d.onboardingToken === 'string' ? d.onboardingToken.trim() : '';
  if (!token) return null;
  const email = typeof d.email === 'string' ? d.email.trim() : '';
  const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim() : null;
  return { token, email, name };
}

// ── Field rules ─────────────────────────────────────────────────────────

export const VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const NAME_MIN = 2;
const NAME_MAX = 80;

/** Collapses inner whitespace and trims. */
export function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export function validName(s: string): boolean {
  const n = cleanText(s).length;
  return n >= NAME_MIN && n <= NAME_MAX;
}

/** Indian mobile number → 10 digits, or null. Accepts +91 / 91 / 0 prefixes, spaces and dashes. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export function validPincode(s: string): boolean {
  return /^[1-9]\d{5}$/.test(s.trim());
}

/** Digits only, at most 6 (for the pincode input). */
export function cleanPincode(s: string): string {
  return s.replace(/\D/g, '').slice(0, 6);
}

export function normalizeVpa(s: string): string {
  return s.trim().toLowerCase();
}

export function validVpa(s: string): boolean {
  return VPA_RE.test(normalizeVpa(s));
}

/** IFSC as typed → uppercase, no spaces. */
export function normalizeIfsc(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase();
}

export function validIfsc(s: string): boolean {
  return IFSC_RE.test(normalizeIfsc(s));
}

/** Account number as typed → digits only (spaces are common when copying from a passbook). */
export function cleanAccountNumber(s: string): string {
  return s.replace(/\D/g, '');
}

export function validAccountNumber(s: string): boolean {
  return /^\d{9,18}$/.test(s);
}

// ── Register ────────────────────────────────────────────────────────────

export type ShopDetailsInput = { shopName: string; ownerName: string; phone: string };
export type AddressInput = { line1: string; line2: string; city: string; state: string; pincode: string };
export type LatLng = { lat: number; lng: number };

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export function validateShopDetails(v: ShopDetailsInput): FieldErrors<keyof ShopDetailsInput> {
  const e: FieldErrors<keyof ShopDetailsInput> = {};
  if (!validName(v.shopName)) e.shopName = 'Enter the shop name (2 to 80 characters).';
  if (!validName(v.ownerName)) e.ownerName = 'Enter the owner’s name (2 to 80 characters).';
  if (!normalizePhone(v.phone)) e.phone = 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.';
  return e;
}

export function validateAddress(v: AddressInput): FieldErrors<keyof AddressInput> {
  const e: FieldErrors<keyof AddressInput> = {};
  const line1 = cleanText(v.line1);
  if (line1.length < 3 || line1.length > 200) e.line1 = 'Enter the shop’s street address.';
  if (cleanText(v.line2).length > 200) e.line2 = 'Keep this under 200 characters.';
  if (!validName(v.city)) e.city = 'Enter the city.';
  if (!validName(v.state)) e.state = 'Enter the state.';
  if (!validPincode(v.pincode)) e.pincode = 'Enter the 6-digit pincode.';
  return e;
}

export const hasErrors = (e: object) => Object.keys(e).length > 0;

const validLatLng = (p: LatLng | null | undefined): p is LatLng =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);

export type RegisterBody = {
  shopName: string;
  ownerName: string;
  phone: string;
  address: { line1: string; line2?: string; city: string; state: string; pincode: string };
  location?: LatLng;
};

/** The register body; throws if a field is invalid (call the validators first). */
export function buildRegisterBody(shop: ShopDetailsInput, address: AddressInput, location?: LatLng | null): RegisterBody {
  if (hasErrors(validateShopDetails(shop)) || hasErrors(validateAddress(address))) throw new Error('Invalid registration details');
  const line2 = cleanText(address.line2);
  return {
    shopName: cleanText(shop.shopName),
    ownerName: cleanText(shop.ownerName),
    phone: normalizePhone(shop.phone)!,
    address: {
      line1: cleanText(address.line1),
      ...(line2 ? { line2 } : {}),
      city: cleanText(address.city),
      state: cleanText(address.state),
      pincode: address.pincode.trim(),
    },
    ...(validLatLng(location) ? { location: { lat: Number(location.lat.toFixed(6)), lng: Number(location.lng.toFixed(6)) } } : {}),
  };
}

/** A geocoder address (src/shared/maps/geocode.ts) → the register address fields it can fill. */
export function addressFromGeo(a: { street?: string; city?: string; state?: string; zipCode?: string }): Partial<AddressInput> {
  const out: Partial<AddressInput> = {};
  if (a.street?.trim()) out.line1 = a.street.trim();
  if (a.city?.trim()) out.city = a.city.trim();
  if (a.state?.trim()) out.state = a.state.trim();
  const pin = a.zipCode ? cleanPincode(a.zipCode) : '';
  if (validPincode(pin)) out.pincode = pin;
  return out;
}

export type RegisterOutcome =
  | { kind: 'ok'; session: unknown }
  /** Fix a field (field is a register body key, e.g. 'phone' or 'pincode', when the server names one). */
  | { kind: 'invalid'; message: string; field?: string }
  /** The onboarding token expired: back to sign-in with `message`. */
  | { kind: 'token_expired'; message: string }
  /** The account already has a shop: sign in again. */
  | { kind: 'already_partner'; message: string }
  | { kind: 'error'; message: string };

const serverText = (data: unknown): string | undefined => {
  const e = (data as { error?: unknown } | null)?.error;
  return typeof e === 'string' && e.trim() ? e.trim() : undefined;
};
const fieldOf = (data: unknown): string | undefined => {
  const f = (data as { field?: unknown } | null)?.field;
  return typeof f === 'string' && f ? f : undefined;
};

/** Maps a server field path ("address.pincode", "location") to the form field that shows it. */
export function formFieldOf(field: string | undefined): string | undefined {
  if (!field) return undefined;
  const last = field.split('.').pop()!;
  return last;
}

export function describeRegisterResponse(status: number, data: unknown): RegisterOutcome {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const code = typeof d.code === 'string' ? d.code : '';
  if (status >= 200 && status < 300 && d.success !== false && d.session && typeof d.session === 'object') return { kind: 'ok', session: d.session };
  if (status >= 200 && status < 300) return { kind: 'error', message: 'FunPrinting sent an unexpected answer. Please try again.' };
  if (status === 401 || code === 'invalid_token') return { kind: 'token_expired', message: 'Your sign-up took too long. Sign in again to continue registering your shop.' };
  if (status === 409 || code === 'already_partner') return { kind: 'already_partner', message: 'This account already has a print shop. Sign in again to open it.' };
  if (status === 400 || code === 'invalid') return { kind: 'invalid', message: serverText(data) ?? 'Check the details and try again.', field: formFieldOf(fieldOf(data)) };
  if (status === 429) return { kind: 'error', message: 'Too many tries. Wait a few minutes and try again.' };
  if (status >= 500) return { kind: 'error', message: 'FunPrinting could not register the shop right now. Please try again.' };
  return { kind: 'error', message: serverText(data) ?? `Registration failed (${status}). Please try again.` };
}

// ── Payouts ─────────────────────────────────────────────────────────────

export type PayoutMethod = 'upi' | 'bank_account';
export type PayoutStatus = 'pending' | 'active' | 'failed';
/** The server's masked view; the only payout data the app keeps. */
export type PayoutInfo = { method: PayoutMethod; display: string; beneficiaryName: string; status: PayoutStatus; failureReason?: string; updatedAt?: string };

export type UpiInput = { vpa: string; beneficiaryName: string };
export type BankInput = { accountNumber: string; confirmAccountNumber: string; ifsc: string; beneficiaryName: string };

export type PayoutBody =
  | { method: 'upi'; vpa: string; beneficiaryName: string }
  | { method: 'bank_account'; accountNumber: string; confirmAccountNumber: string; ifsc: string; beneficiaryName: string };

export function validateUpi(v: UpiInput): FieldErrors<keyof UpiInput> {
  const e: FieldErrors<keyof UpiInput> = {};
  if (!validVpa(v.vpa)) e.vpa = 'Enter a UPI ID like name@okbank.';
  if (!validName(v.beneficiaryName)) e.beneficiaryName = 'Enter the name on the UPI account (2 to 80 characters).';
  return e;
}

export function validateBank(v: BankInput): FieldErrors<keyof BankInput> {
  const e: FieldErrors<keyof BankInput> = {};
  const acc = cleanAccountNumber(v.accountNumber);
  if (!validAccountNumber(acc)) e.accountNumber = 'Enter the account number (9 to 18 digits).';
  else if (cleanAccountNumber(v.confirmAccountNumber) !== acc) e.confirmAccountNumber = 'The account numbers don’t match.';
  if (!validIfsc(v.ifsc)) e.ifsc = 'Enter the 11-character IFSC, like HDFC0001234.';
  if (!validName(v.beneficiaryName)) e.beneficiaryName = 'Enter the account holder’s name (2 to 80 characters).';
  return e;
}

/** The POST /api/partner/payout body; throws if invalid (call the validators first). */
export function buildPayoutBody(input: ({ method: 'upi' } & UpiInput) | ({ method: 'bank_account' } & BankInput)): PayoutBody {
  if (input.method === 'upi') {
    if (hasErrors(validateUpi(input))) throw new Error('Invalid UPI details');
    return { method: 'upi', vpa: normalizeVpa(input.vpa), beneficiaryName: cleanText(input.beneficiaryName) };
  }
  if (hasErrors(validateBank(input))) throw new Error('Invalid bank details');
  return {
    method: 'bank_account',
    accountNumber: cleanAccountNumber(input.accountNumber),
    confirmAccountNumber: cleanAccountNumber(input.confirmAccountNumber),
    ifsc: normalizeIfsc(input.ifsc),
    beneficiaryName: cleanText(input.beneficiaryName),
  };
}

/** { payout } → the masked payout, null when none is set, undefined when the body is not understood. */
export function parsePayoutResponse(data: unknown): PayoutInfo | null | undefined {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  if (!d || !('payout' in d)) return undefined;
  if (d.payout === null) return null;
  const p = d.payout && typeof d.payout === 'object' ? (d.payout as Record<string, unknown>) : null;
  if (!p || (p.method !== 'upi' && p.method !== 'bank_account') || typeof p.display !== 'string') return undefined;
  const status: PayoutStatus = p.status === 'active' || p.status === 'failed' ? p.status : 'pending';
  return {
    method: p.method,
    display: p.display,
    beneficiaryName: typeof p.beneficiaryName === 'string' ? p.beneficiaryName : '',
    status,
    ...(typeof p.failureReason === 'string' && p.failureReason.trim() ? { failureReason: p.failureReason.trim() } : {}),
    ...(typeof p.updatedAt === 'string' ? { updatedAt: p.updatedAt } : {}),
  };
}

export type PayoutOutcome = { ok: true; payout: PayoutInfo | null } | { ok: false; message: string; field?: string; code: string };

export function describePayoutResponse(status: number, data: unknown): PayoutOutcome {
  const code = typeof (data as { code?: unknown } | null)?.code === 'string' ? String((data as { code: string }).code) : status === 429 ? 'rate_limited' : `http_${status}`;
  if (status >= 200 && status < 300) {
    const payout = parsePayoutResponse(data);
    return payout === undefined ? { ok: false, code: 'bad_response', message: 'FunPrinting sent an unexpected answer. Please try again.' } : { ok: true, payout };
  }
  switch (code) {
    case 'invalid_payout':
      return { ok: false, code, message: serverText(data) ?? 'Check the payout details and try again.', field: formFieldOf(fieldOf(data)) };
    case 'payout_rejected':
      return { ok: false, code, message: serverText(data) ?? 'The bank or UPI ID could not be verified. Check the details, or try another account.' };
    case 'payouts_unavailable':
      return { ok: false, code, message: 'Online payouts are not available right now. You can still take cash (COD) orders; try again later.' };
    case 'rate_limited':
      return { ok: false, code, message: 'Too many changes. Wait a few minutes and try again.' };
    default:
      if (status === 401 || status === 403) return { ok: false, code, message: 'Sign in again to change payout details.' };
      if (status >= 500) return { ok: false, code, message: 'FunPrinting could not save the payout details right now. Please try again.' };
      return { ok: false, code, message: serverText(data) ?? `Could not save the payout details (${status}).` };
  }
}

/** Status chip for a payout. */
export function payoutStatusLabel(p: PayoutInfo): { label: string; tone: 'success' | 'warning' | 'danger'; note?: string } {
  if (p.status === 'active') return { label: 'Active', tone: 'success' };
  if (p.status === 'failed') return { label: 'Failed', tone: 'danger', note: p.failureReason ?? 'The details could not be verified. Change them to try again.' };
  return { label: 'Verifying', tone: 'warning', note: p.method === 'bank_account' ? 'Bank accounts take about 15 minutes to verify.' : 'This usually takes a few minutes.' };
}

export const NO_CONNECTION = 'Check your internet connection and try again.';
