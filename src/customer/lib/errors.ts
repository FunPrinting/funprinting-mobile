/** Words for failures the customer sees. */
import { NotSignedInError } from '../../shared/auth/tokens';

export function isOffline(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && /network|timed? ?out|abort/i.test(error.message));
}

export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof NotSignedInError) return 'Please sign in again.';
  if (isOffline(error)) return 'No connection to FunPrinting. Check your internet and try again.';
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/** The server's { error } text for a failed API response. */
export function apiError(res: { status: number; data?: any }, fallback: string): string {
  const msg = typeof res.data?.error === 'string' ? res.data.error : undefined;
  if (res.status === 401) return 'Please sign in again.';
  if (res.status === 429) return msg || 'Too many tries. Please wait a minute and try again.';
  return msg || `${fallback} (${res.status})`;
}
