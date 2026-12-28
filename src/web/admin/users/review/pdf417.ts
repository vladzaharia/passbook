import { readLicence } from './aamva-fields.ts';
import { issuerFor } from './aamva-issuers.ts';
import { readBcId } from './bc-id.ts';
import type { DocumentRead } from './document-read.ts';

const HEADER = '@\n\x1e\rANSI ';
const MAX_BYTES = 2048;

// Permit blanks only where documented by the standard or issuer calibration sheet.
const michiganBlanks = new Set(['DCA', 'DCB', 'DCD', 'DAU', 'DAY', 'DCF', 'DCG']);
function permitsBlank(layout: string, originalLicence: boolean, id: string, raw: string) {
  // DL/ID-2000 §E.4.5 pads empty restriction and endorsement lists to their full widths.
  if (originalLicence)
    return (id === 'DAS' && raw === ' '.repeat(10)) || (id === 'DAT' && raw === ' '.repeat(5));
  if (layout === '6360100900' && /^ZF[ABD-K]$/.test(id)) return raw === '';
  if (layout === '6360001002' && id === 'DCU') return raw === '' || raw === ' ' || raw === '     ';
  return layout === '6360321000' && michiganBlanks.has(id) && (raw === '' || raw === ' ');
}

// Florida (2019) and Nebraska (2021) calibration sheets terminate the last
// field with LF before CR. Nebraska also starts its extension with an empty ZN.
function fieldLines(layout: string, type: string, body: string) {
  if (layout !== '6360100900' && layout !== '6360540900') return body.split('\n');
  const rows = body.split('\n');
  if (rows.at(-1) === '') rows.pop();
  if (type === 'ZN' && rows[0] === 'ZN') rows.shift();
  return rows;
}

// Annex D.12. The original DL/ID-2000 directory omits the jurisdiction version.
function directory(data: string) {
  if (!data.startsWith(HEADER)) return null;
  const header = /^(\d{6})(\d{2})/.exec(data.slice(HEADER.length));
  if (!header) return null;
  const issuer = issuerFor(Number(header[1]));
  const version = Number(header[2]);
  if (!issuer || version < 1 || version > 12) return null;
  const start = HEADER.length + 8;
  const digits = version === 1 ? 2 : 4;
  const info = data.slice(start, start + digits);
  if (info.length !== digits || !/^\d+$/.test(info)) return null;
  const count = Number(info.slice(-2));
  const layout = data.slice(HEADER.length, start + digits - 2);
  let offset = start + digits + 10 * count;
  let kind: 'DL' | 'ID' | undefined;
  const fields = new Map<string, string>();
  const seen = new Set<string>();
  for (let index = 0; index < count; index++) {
    const entry = data.slice(start + digits + 10 * index, start + digits + 10 * (index + 1));
    const descriptor = /^([A-Z]{2})(\d{4})(\d{4})$/.exec(entry);
    if (!descriptor) return null;
    const type = descriptor[1];
    if (!type || seen.has(type)) return null;
    seen.add(type);
    if (index === 0) {
      if (type !== 'DL' && type !== 'ID') return null;
      kind = type;
    } else if (type !== issuer.extension) return null;

    const end = offset + Number(descriptor[3]);
    if (
      Number(descriptor[2]) !== offset ||
      end > data.length ||
      end - offset < 7 ||
      !data.startsWith(type, offset) ||
      data[end - 1] !== '\r'
    )
      return null;
    const rows = fieldLines(layout, type, data.slice(offset + 2, end - 1));
    if (!rows.length) return null;
    for (const field of rows) {
      if (field.includes('\r')) return null;
      const id = field.slice(0, 3);
      const value = id === 'SIG' ? field.slice(3) : field.slice(3).trim();
      if (!/^[A-Z][A-Z0-9]{2}$/.test(id) || fields.has(id)) return null;
      if (!value && !permitsBlank(layout, version === 1 && type === 'DL', id, field.slice(3)))
        return null;
      if (type === issuer.extension) {
        if (!id.startsWith(type)) return null;
      } else if (
        !id.startsWith('D') &&
        !(version === 1 && /^PA[A-F]$/.test(id)) &&
        !(version === 12 && (id === 'SCV' || id === 'SIG'))
      )
        return null;
      fields.set(id, value);
    }
    offset = end;
  }
  return kind && offset === data.length ? { issuer, version, kind, fields, layout } : null;
}

// Version 12 can include an 80-character signature. Check framing and coverage only.
function signatureFields(fields: Map<string, string>) {
  const signature = fields.get('SIG');
  const coverage = fields.get('SCV');
  if (!signature) return !coverage;
  if (!/^[ -~]{80}$/.test(signature)) return false;
  if (!coverage) return true;
  const lists = coverage.split(';');
  if (lists.length !== 2) return false;
  const codes = lists.flatMap((list) => (list ? list.split(',') : []));
  return (
    codes.length === fields.size - 2 &&
    new Set(codes).size === codes.length &&
    codes.every((code) => code !== 'SIG' && code !== 'SCV' && fields.has(code))
  );
}

export function pdf417Document(bytes: Uint8Array): DocumentRead | null {
  if (bytes.length > MAX_BYTES) return null;
  // ISO-8859-1, one character per byte. Preserve offsets and reject embedded controls.
  const data = String.fromCharCode(...bytes);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: only AAMVA delimiters are permitted
  if (/[^\n\r\x1e\x20-\x7e\xa0-\xff]/.test(data) || data.indexOf('\x1e', 3) !== -1) return null;
  if (data.startsWith('%BC')) return readBcId(data);
  const parsed = directory(data);
  if (!parsed || !signatureFields(parsed.fields)) return null;
  return readLicence(parsed);
}

export function pdf417BirthDate(bytes: Uint8Array): string | null {
  return pdf417Document(bytes)?.birthDate ?? null;
}

export interface SymbolBytes {
  format: string;
  isValid: boolean;
  hasECI: boolean;
  bytes: Uint8Array;
  bytesECI: Uint8Array;
}

/** Accept only one unambiguous byte stream. Clear both decoder buffers on every exit. */
export function observedDocument(symbols: readonly SymbolBytes[]): DocumentRead | null {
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
    return pdf417Document(symbol.bytes);
  } finally {
    for (const symbol of symbols) {
      symbol.bytes.fill(0);
      symbol.bytesECI.fill(0);
    }
  }
}

export function observedBirthDate(symbols: readonly SymbolBytes[]): string | null {
  return observedDocument(symbols)?.birthDate ?? null;
}
