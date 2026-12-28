// PassBook compact v1. All multibyte integers are unsigned, big endian.
// The 64-byte raw signature follows the header and entries. NDEF framing is separate.
export const RECORD_VERSION = 1;
export const ALG_P256 = 1;
export const MAX_ENTRIES = 8;
export const HEADER_LEN = 17;
export const ENTRY_LEN = 7;
export const SIG_LEN = 64;
export const RECORD_MAX_LEN = HEADER_LEN + ENTRY_LEN * MAX_ENTRIES + SIG_LEN;
export const RECORD_EPOCH_MS = Date.UTC(2026, 0, 1);
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const ISSUED_MAX = 0xff_ffff;

export type TagRecordErrorCode =
  | 'length'
  | 'version'
  | 'algorithm'
  | 'flags'
  | 'entries'
  | 'ttl'
  | 'field';

export class TagRecordError extends RangeError {
  readonly code: TagRecordErrorCode;
  constructor(code: TagRecordErrorCode, message: string) {
    super(`tag-record: ${message}`);
    this.name = 'TagRecordError';
    this.code = code;
  }
}

export interface TagRecordEntry {
  catalog: number;
  product: number;
  unit: number;
  startHours: number;
  durationHours: number;
}

export interface TagRecordHeader {
  alg: number;
  kid: number;
  /** Minutes since the epoch, UTC. */
  issued: number;
  ttlHours: number;
  serial: number;
  /** One randomly allocated subject handle scoped to this issuer and assignment. */
  handle: string;
  entries: readonly TagRecordEntry[];
}

export interface ParsedTagRecord extends TagRecordHeader {
  version: number;
  body: Uint8Array;
  sig: Uint8Array;
}

function int(value: number, max: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max)
    throw new TagRecordError('field', `${name} is out of range`);
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex))
    throw new TagRecordError('field', 'not hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function issuedFromMs(ms: number): number {
  const minutes = Math.floor((ms - RECORD_EPOCH_MS) / MINUTE_MS);
  int(minutes, ISSUED_MAX, 'issued');
  return minutes;
}

export const issuedToMs = (issued: number): number => RECORD_EPOCH_MS + issued * MINUTE_MS;
export const recordExpiresMs = (r: Pick<TagRecordHeader, 'issued' | 'ttlHours'>): number =>
  issuedToMs(r.issued) + r.ttlHours * HOUR_MS;

export function entryExpiresMs(issued: number, entry: TagRecordEntry): number {
  return issuedToMs(issued) + (entry.startHours + entry.durationHours) * HOUR_MS;
}

export function entryActiveAt(issued: number, entry: TagRecordEntry, nowMs: number): boolean {
  const start = issuedToMs(issued) + entry.startHours * HOUR_MS;
  return nowMs >= start && nowMs < entryExpiresMs(issued, entry);
}

function checkFields(h: TagRecordHeader): void {
  if (h.alg !== ALG_P256) throw new TagRecordError('algorithm', 'unsupported signature suite');
  int(h.kid, 255, 'kid');
  int(h.issued, ISSUED_MAX, 'issued');
  int(h.serial, 65535, 'serial');
  int(h.ttlHours, 255, 'ttlHours');
  if (!h.ttlHours) throw new TagRecordError('ttl', 'empty lifetime');
  if (typeof h.handle !== 'string' || !/^[0-9a-f]{16}$/.test(h.handle))
    throw new TagRecordError('field', 'expected an eight-byte handle');
  if (!Array.isArray(h.entries) || !h.entries.length || h.entries.length > MAX_ENTRIES)
    throw new TagRecordError('entries', 'expected one to eight units');
  const seen = new Set<number>();
  let previous = -1;
  for (const entry of h.entries) {
    int(entry.catalog, 255, 'catalog');
    int(entry.product, 65535, 'product');
    int(entry.unit, 65535, 'unit');
    int(entry.startHours, 255, 'startHours');
    int(entry.durationHours, 255, 'durationHours');
    if (!entry.durationHours || entry.startHours + entry.durationHours > h.ttlHours)
      throw new TagRecordError('ttl', 'entry outside the record lifetime');
    const alias = entry.catalog * 65536 + entry.unit;
    const position = (entry.catalog * 65536 + entry.product) * 65536 + entry.unit;
    if (seen.has(alias) || position <= previous)
      throw new TagRecordError('entries', 'duplicate alias or unsorted entries');
    previous = position;
    seen.add(alias);
  }
}

export function encodeRecordBody(h: TagRecordHeader): Uint8Array {
  checkFields(h);
  const bytes = new Uint8Array(HEADER_LEN + ENTRY_LEN * h.entries.length);
  const v = new DataView(bytes.buffer);
  bytes.set([(RECORD_VERSION << 4) | h.alg, h.kid, h.entries.length - 1, h.issued >>> 16]);
  v.setUint16(4, h.issued & 65535);
  bytes[6] = h.ttlHours;
  v.setUint16(7, h.serial);
  bytes.set(hexToBytes(h.handle), 9);
  for (const [i, e] of h.entries.entries()) {
    const offset = HEADER_LEN + i * ENTRY_LEN;
    v.setUint8(offset, e.catalog);
    v.setUint16(offset + 1, e.product);
    v.setUint16(offset + 3, e.unit);
    v.setUint8(offset + 5, e.startHours);
    v.setUint8(offset + 6, e.durationHours);
  }
  return bytes;
}

export function encodeTagRecord(h: TagRecordHeader, sig: Uint8Array): Uint8Array {
  if (sig.length !== SIG_LEN)
    throw new TagRecordError('length', 'expected a raw 64-byte signature');
  const body = encodeRecordBody(h);
  const bytes = new Uint8Array(body.length + SIG_LEN);
  bytes.set(body);
  bytes.set(sig, body.length);
  return bytes;
}

export function parseRecordBody(bytes: Uint8Array): TagRecordHeader {
  if (bytes.length < HEADER_LEN + ENTRY_LEN) throw new TagRecordError('length', 'truncated body');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = v.getUint8(0);
  if (tag >>> 4 !== RECORD_VERSION) throw new TagRecordError('version', 'unsupported version');
  const count = v.getUint8(2) + 1;
  if (count > MAX_ENTRIES) throw new TagRecordError('flags', 'reserved bits set');
  if (bytes.length !== HEADER_LEN + count * ENTRY_LEN)
    throw new TagRecordError('length', 'wrong entry count');
  const entries: TagRecordEntry[] = [];
  for (let offset = HEADER_LEN; offset < bytes.length; offset += ENTRY_LEN) {
    entries.push({
      catalog: v.getUint8(offset),
      product: v.getUint16(offset + 1),
      unit: v.getUint16(offset + 3),
      startHours: v.getUint8(offset + 5),
      durationHours: v.getUint8(offset + 6),
    });
  }
  const h = {
    alg: tag & 15,
    kid: v.getUint8(1),
    issued: v.getUint8(3) * 65536 + v.getUint16(4),
    ttlHours: v.getUint8(6),
    serial: v.getUint16(7),
    handle: bytesToHex(bytes.subarray(9, 17)),
    entries,
  };
  checkFields(h);
  return h;
}

export function parseTagRecord(bytes: Uint8Array): ParsedTagRecord {
  if (bytes.length < HEADER_LEN + ENTRY_LEN + SIG_LEN || bytes.length > RECORD_MAX_LEN)
    throw new TagRecordError('length', 'wrong record length');
  const body = Uint8Array.from(bytes.subarray(0, -SIG_LEN));
  return {
    ...parseRecordBody(body),
    version: RECORD_VERSION,
    body,
    sig: Uint8Array.from(bytes.subarray(-SIG_LEN)),
  };
}

export function tryParseTagRecord(bytes: Uint8Array): ParsedTagRecord | null {
  try {
    return parseTagRecord(bytes);
  } catch (e) {
    if (e instanceof TagRecordError) return null;
    throw e;
  }
}
const B64 = /^[A-Za-z0-9_-]*$/;

/** Wire form of a record on the API: base64url without padding. */
export function recordToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 137 bytes (the longest record) as base64url without padding. */
const B64_MAX = 183;

export function recordFromBase64Url(text: string): Uint8Array {
  if (text.length > B64_MAX || !B64.test(text) || text.length % 4 === 1)
    throw new TagRecordError('field', 'not base64url');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // Non-canonical trailing bits would give two texts for one record.
  if (recordToBase64Url(out) !== text) throw new TagRecordError('field', 'non-canonical base64url');
  return out;
}
