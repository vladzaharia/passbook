import { BirthDateSchema } from '@/shared/contracts/person-details.ts';

const HEADER = '@\n\x1e\rANSI 636054110102';
const REQUIRED = ['DAQ', 'DCS', 'DAC', 'DAD', 'DBD', 'DBA', 'DBB', 'DAJ', 'DCG'];
const MAX_BYTES = 2048;

function matches(bytes: Uint8Array, at: number, value: string) {
  return (
    at + value.length <= bytes.length &&
    Array.from(value).every((char, index) => bytes[at + index] === char.charCodeAt(0))
  );
}

function digits(bytes: Uint8Array, at: number, count: number) {
  let result = 0;
  for (let i = 0; i < count; i++) {
    const value = bytes[at + i];
    if (value === undefined || value < 48 || value > 57) return -1;
    result = result * 10 + value - 48;
  }
  return result;
}

function date(bytes: Uint8Array, at: number, end: number): string | null {
  if (end - at !== 8 || digits(bytes, at, 8) < 0) return null;
  const mmddyyyy = String.fromCharCode(...bytes.subarray(at, end));
  const value = `${mmddyyyy.slice(4)}-${mmddyyyy.slice(0, 2)}-${mmddyyyy.slice(2, 4)}`;
  return BirthDateSchema.safeParse(value).success ? value : null;
}

/** Nebraska DMV 2026 calibration sheet, AAMVA 11/J01. Only the birth date leaves this parser. */
export function pdf417BirthDate(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_BYTES || !matches(bytes, 0, HEADER)) return null;
  const seen = new Set<string>();
  let at = HEADER.length + 20;
  let birth: string | null = null;
  for (const [i, kind] of ['DL', 'ZN'].entries()) {
    const descriptor = HEADER.length + i * 10;
    const start = digits(bytes, descriptor + 2, 4);
    const size = digits(bytes, descriptor + 6, 4);
    const end = start + size;
    if (
      !matches(bytes, descriptor, kind) ||
      start !== at ||
      size < 7 ||
      end > bytes.length ||
      !matches(bytes, start, kind) ||
      bytes[end - 1] !== 13
    )
      return null;
    at += 2;
    while (at < end - 1) {
      const id = String.fromCharCode(...bytes.subarray(at, at + 3));
      if (
        !/^[A-Z][A-Z0-9]{2}$/.test(id) ||
        !id.startsWith(kind === 'DL' ? 'D' : kind) ||
        seen.has(id)
      )
        return null;
      seen.add(id);
      at += 3;
      const begin = at;
      while (at < end - 1 && bytes[at] !== 10) {
        const value = bytes[at];
        if (value === undefined || value < 32 || value > 126) return null;
        at++;
      }
      if (begin === at) return null;
      if (id === 'DAJ' && (!matches(bytes, begin, 'NE') || at - begin !== 2)) return null;
      if (id === 'DCG' && (!matches(bytes, begin, 'USA') || at - begin !== 3)) return null;
      if (id === 'DBB') birth = date(bytes, begin, at);
      if ((id === 'DBD' || id === 'DBA') && !date(bytes, begin, at)) return null;
      if (at === end - 1) break;
      at++;
      if (at === end - 1) return null;
    }
    at = end;
  }
  return at === bytes.length && REQUIRED.every((key) => seen.has(key)) ? birth : null;
}

export interface SymbolBytes {
  format: string;
  isValid: boolean;
  hasECI: boolean;
  bytes: Uint8Array;
  bytesECI: Uint8Array;
}

/** The reader may provide only unambiguous unsigned bytes. Clear both decoder buffers on every exit. */
export function observedBirthDate(symbols: readonly SymbolBytes[]): string | null {
  try {
    const symbol = symbols[0];
    if (
      symbols.length !== 1 ||
      !symbol ||
      symbol.format !== 'PDF417' ||
      !symbol.isValid ||
      symbol.hasECI
    )
      return null;
    return pdf417BirthDate(symbol.bytes);
  } finally {
    for (const symbol of symbols) {
      symbol.bytes.fill(0);
      symbol.bytesECI.fill(0);
    }
  }
}
