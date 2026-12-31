/**
 * Deleting an account (both apps) or a shop (partner owner). Pure, no React Native imports (tested with node --test).
 *
 * Server (FunPrinting-Web):
 * - POST /api/account/delete  { confirm: 'DELETE' }        customer or partner bearer auth → 200 { success: true }
 * - POST /api/partner/delete  { confirm: '<shop name>' }   partner owner                   → 200 { success: true }
 * - Errors { success: false, code, error }: 400 confirm_required | confirm_mismatch, 403 owner_only,
 *   409 orders_in_progress (the server's text says which orders), 429, 401.
 * - What happens, for people: <web>/account/delete
 */
export const ACCOUNT_DELETE_PATH = '/api/account/delete';
export const SHOP_DELETE_PATH = '/api/partner/delete';
export const DELETE_WORD = 'DELETE';
/** The public page explaining deletion, on the host the app is talking to. */
export function deletionHelpUrl(webBase: string): string {
  return `${webBase.replace(/\/+$/, '')}/account/delete`;
}
/** "Delete my account" needs DELETE typed exactly (case matters, surrounding spaces don't). */
export function accountConfirmOk(typed: string): boolean {
  return typed.trim() === DELETE_WORD;
}
const fold = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
/** "Delete shop" needs the shop name; case and extra spaces don't matter. An empty name never matches. */
export function shopNameMatches(typed: string, shopName: string | null | undefined): boolean {
  const want = fold(shopName ?? '');
  return want.length > 0 && fold(typed) === want;
}
export function accountDeleteBody(): { confirm: string } {
  return { confirm: DELETE_WORD };
}
/** Sends the shop name as the server has it, so a case-only difference in what was typed still matches. */
export function shopDeleteBody(shopName: string): { confirm: string } {
  return { confirm: shopName.trim() };
}
export type DeleteOutcome = { ok: true } | { ok: false; code: string; message: string };
export const NO_CONNECTION = 'Check your internet connection and try again.';
function field(data: unknown, key: string): string {
  const v = data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v.trim() : '';
}
/** A deletion answer → ok, or a message for people. 409 orders_in_progress shows the server's own text. */
export function describeDeleteResponse(status: number, data: unknown): DeleteOutcome {
  const code = field(data, 'code');
  const serverText = field(data, 'error');
  const success = data && typeof data === 'object' ? (data as Record<string, unknown>).success : undefined;
  if (status >= 200 && status < 300 && success !== false) return { ok: true };
  const c = code || (status === 401 ? 'unauthorized' : status === 429 ? 'rate_limited' : `http_${status}`);
  return { ok: false, code: c, message: deletionErrorMessage(c, status, serverText) };
}
export function deletionErrorMessage(code: string, status: number, serverText = ''): string {
  switch (code) {
    case 'confirm_required':
      return 'Type the confirmation text to delete.';
    case 'confirm_mismatch':
      return 'The confirmation text does not match. Check it and try again.';
    case 'owner_only':
      return 'Only the shop owner can do this.';
    case 'orders_in_progress':
      return serverText || 'Some orders are still in progress. Finish or cancel them, then try again.';
    case 'rate_limited':
      return 'Too many attempts. Wait a minute and try again.';
    case 'unauthorized':
      return 'Your sign-in has ended. Sign in again, then try again.';
  }
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.';
  return serverText || `Could not delete (${status || 'no answer'}). Try again.`;
}
