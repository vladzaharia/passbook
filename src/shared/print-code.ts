/**
 * The printed pass code: 32 characters from a 20-character alphabet with no look-alikes. Positions 0..29
 * are the payload (derived from the print, never stored); 30 and 31 are check characters.
 */

export const PRINT_CODE_ALPHABET = '23456789CFHJKMPRTVWX';
export const PRINT_CODE_PAYLOAD_LENGTH = 30;
export const PRINT_CODE_LENGTH = 32;
/** Largest prime at or below 20 * 20; check values 397..399 never occur. */
const CHECK_MODULUS = 397;
const BASE = BigInt(PRINT_CODE_ALPHABET.length);

/** A canonical print code: exact alphabet and length (the check is separate). */
export const PRINT_CODE_PATTERN = /^[2-9CFHJKMPRTVWX]{32}$/;

/** Sample code with a valid check, for fixtures and previews. */
export const DEMO_PRINT_CODE = 'H6K34V5JW3T834MM494VM3W59W3WWK9J';

/** Look-alikes whose cluster has one member in the alphabet. A wrong guess still fails the check. */
export const PRINT_CODE_ALIASES: Readonly<Record<string, string>> = {
  B: '8',
  S: '5',
  Z: '2',
  G: '6',
  N: 'M',
  U: 'V',
  Y: 'V',
};

export type PrintCodeError = 'length' | 'char' | 'check';
export type NormalisedPrintCode = { code: string } | { error: PrintCodeError };

const indexIn = (ch: string): number => PRINT_CODE_ALPHABET.indexOf(ch);

/** The two check characters for a 30-character payload. */
export function printCodeCheck(payload: string): string {
  let sum = 0;
  for (let i = 0; i < payload.length; i++) sum += (i + 1) * indexIn(payload.charAt(i));
  const s = sum % CHECK_MODULUS;
  return PRINT_CODE_ALPHABET.charAt(Math.floor(s / 20)) + PRINT_CODE_ALPHABET.charAt(s % 20);
}

/** 30 big-endian base-20 digits of the bytes read as one integer (reduced mod 20^30). */
export function encodePrintCodePayload(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  n %= BASE ** BigInt(PRINT_CODE_PAYLOAD_LENGTH);
  let out = '';
  for (let i = 0; i < PRINT_CODE_PAYLOAD_LENGTH; i++) {
    out = PRINT_CODE_ALPHABET.charAt(Number(n % BASE)) + out;
    n /= BASE;
  }
  return out;
}

/** The full code from 32 derived bytes: payload plus check. */
export function encodePrintCode(bytes: Uint8Array): string {
  const payload = encodePrintCodePayload(bytes);
  return payload + printCodeCheck(payload);
}

/** True for a canonical code whose check characters match. */
export function isValidPrintCode(code: string): boolean {
  return (
    PRINT_CODE_PATTERN.test(code) &&
    printCodeCheck(code.slice(0, PRINT_CODE_PAYLOAD_LENGTH)) ===
      code.slice(PRINT_CODE_PAYLOAD_LENGTH)
  );
}

/**
 * Typed text to upper-case ASCII with separators (space, `-`, `.`, `_`, `·`) dropped, or null. NFKC runs per
 * character and must give exactly one ASCII character, so `ß` (to "SS") or `™` (to "TM") is refused, not expanded.
 */
export function foldTypedCode(raw: string): string | null {
  let out = '';
  for (const ch of raw) {
    const k = ch.normalize('NFKC');
    if (/^[\s\-._·]$/u.test(k)) continue;
    if (k.length !== 1 || k > '\x7f') return null;
    out += k;
  }
  return out.toUpperCase();
}

/** Typed or scanned text to the canonical code, or why it is not one. */
export function normalisePrintCode(raw: string): NormalisedPrintCode {
  const cleaned = foldTypedCode(raw);
  if (cleaned === null) return { error: 'char' };
  let code = '';
  for (const ch of cleaned) {
    const mapped = PRINT_CODE_ALIASES[ch] ?? ch;
    if (indexIn(mapped) < 0) return { error: 'char' };
    code += mapped;
  }
  if (code.length !== PRINT_CODE_LENGTH) return { error: 'length' };
  return isValidPrintCode(code) ? { code } : { error: 'check' };
}

export const SETUP_CODE_LENGTH = 8;

/** A typed setup code (`XXXX-XXXX`, any case, look-alikes, spaces) as 8 alphabet symbols, or null. */
export function normaliseSetupCode(raw: string): string | null {
  const cleaned = foldTypedCode(raw);
  if (cleaned === null) return null;
  let code = '';
  for (const ch of cleaned) {
    const mapped = PRINT_CODE_ALIASES[ch] ?? ch;
    if (indexIn(mapped) < 0) return null;
    code += mapped;
  }
  return code.length === SETUP_CODE_LENGTH ? code : null;
}
