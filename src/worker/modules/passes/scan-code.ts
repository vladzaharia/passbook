import type { PassJson } from '../../../passkit/types.ts';
import { normalizeLookup } from '../../../shared/scan-lookup.ts';
import { sha256Hex } from '../../platform/ids.ts';

export { freshScanCode as newScanCode } from './scan-code-seal.ts';

/** The message of the primary barcode: `barcodes[0]`, else the legacy `barcode`. */
export function primaryBarcodeMessage(pass: PassJson): string | null {
  const record = pass as { barcodes?: { message?: unknown }[]; barcode?: { message?: unknown } };
  const message = record.barcodes?.[0]?.message ?? record.barcode?.message;
  return typeof message === 'string' && message !== '' ? message : null;
}

/** SHA-256 hex of the primary barcode message, or null when the pass has none. */
export async function barcodeHashOf(pass: PassJson): Promise<string | null> {
  const message = primaryBarcodeMessage(pass);
  return message === null ? null : sha256Hex(message);
}

/** SHA-256 hex of the normalized lookup value (C7). */
export function lookupHashOf(value: string): Promise<string> {
  return sha256Hex(normalizeLookup(value));
}

/** The lookup input's value as a string, or null when it is absent, empty or not a string or integer. */
export function lookupValueOf(
  personalization: Record<string, unknown>,
  input: string,
): string | null {
  const value = personalization[input];
  const text = typeof value === 'string' ? value : Number.isInteger(value) ? String(value) : '';
  return normalizeLookup(text) === '' ? null : text;
}
