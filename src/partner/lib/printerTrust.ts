/**
 * How printer connection errors and encryption are shown to the shop. The decisions (pins,
 * retries) are made natively (modules/printer-discovery IppPolicy.kt); this file only maps
 * their error codes to messages. No React Native imports (tested with node --test).
 */
import { WRONG_NETWORK_MESSAGE, isWrongNetwork } from './printerNetwork.ts';

export type Security = 'encrypted' | 'not-encrypted';

/** Codes the native printer module rejects with (besides the per-function fallbacks). */
export type PrinterErrorCode =
  | 'CERT_CHANGED'
  | 'PRINTER_UNREACHABLE'
  | 'PRINTER_NETWORK_MISSING'
  | 'TLS_FAILED'
  | 'TLS_REQUIRED'
  | 'SEND_INTERRUPTED'
  | 'PRINTER_STALLED'
  | 'NO_RESPONSE'
  | 'PRINTER_REJECTED'
  | 'BAD_ADDRESS'
  | 'OUT_OF_MEMORY'
  | 'INTERNAL'
  | 'UNSUPPORTED';

export const CERT_CHANGED_MESSAGE = "This printer's security certificate changed. If you replaced the printer, tap Trust again in Printer settings";

/** Errors after which the printer may already have the job: never send it again automatically. */
const MAY_HAVE_PRINTED = new Set(['SEND_INTERRUPTED', 'PRINTER_STALLED', 'NO_RESPONSE']);

export function errorCode(err: unknown): string | undefined {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function isCertChanged(err: unknown): boolean {
  if (errorCode(err) === 'CERT_CHANGED') return true;
  return err instanceof Error && /printer certificate changed|security certificate changed/i.test(err.message);
}

export function mayHavePrinted(err: unknown): boolean {
  const code = errorCode(err);
  return code !== undefined && MAY_HAVE_PRINTED.has(code);
}

/** The native module is there but this platform does not implement the call (iOS). */
export function isUnsupported(err: unknown): boolean {
  return errorCode(err) === 'UNSUPPORTED';
}

export class PrinterError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'PrinterError';
    this.code = code;
  }
}

/** The error as the shop should read it, keeping its code. */
export function toPrinterError(err: unknown): PrinterError {
  if (err instanceof PrinterError) return err;
  const code = errorCode(err);
  if (isCertChanged(err)) return new PrinterError(CERT_CHANGED_MESSAGE, 'CERT_CHANGED');
  // Not on the printer's Wi-Fi (or the connection left over mobile data)
  if (isWrongNetwork(err)) return new PrinterError(WRONG_NETWORK_MESSAGE, 'PRINTER_NETWORK_MISSING');
  const message = err instanceof Error ? err.message : String(err);
  return new PrinterError(message, code);
}

/** A saved printer's connection: what the probe found, else what its address says. */
export function securityOf(p: { address: string; security?: Security }): Security {
  if (p.security) return p.security;
  return /^(ipps|https):\/\//i.test(p.address.trim()) ? 'encrypted' : 'not-encrypted';
}

export function securityLabel(s: Security): string {
  return s === 'encrypted' ? 'Encrypted' : 'Not encrypted';
}

/** Short form for the screen: first 8 bytes, "AB:CD:...". */
export function shortFingerprint(fp?: string | null): string {
  const hex = String(fp ?? '').replace(/:/g, '').toLowerCase();
  return hex.slice(0, 16).toUpperCase().replace(/(..)(?!$)/g, '$1:');
}
