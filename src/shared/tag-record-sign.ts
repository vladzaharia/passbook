// The issuer and reader supply their own trusted context. A signature says nothing about chip originality.
import {
  ALG_P256,
  bytesToHex,
  hexToBytes,
  issuedToMs,
  type ParsedTagRecord,
  recordExpiresMs,
  TagRecordError,
  tryParseTagRecord,
} from './tag-record.ts';

export type TagRecordMode = 'live' | 'test';
/** Chip technology signed into the record: 1 is Type 2 (NTAG21x, Ultralight), 2 is ISO-DEP NTAG 424 DNA. */
export const TAG_TECH = { type2: 1, ntag424: 2 } as const;
export type TagTech = (typeof TAG_TECH)[keyof typeof TAG_TECH];

const TEXT = new TextEncoder();
const DOMAIN = TEXT.encode('PBTR');
const SIGNED_INPUT_VERSION = 1;
const SUBJECT_PREFIX = 1;
const SUBJECT_KEY_LEN = 16;
const ORG_RE = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
const HANDLE_HEX = /^[0-9a-f]{16}$/;
const UID_RE = /^(?:[0-9a-f]{8}|[0-9a-f]{14}|[0-9a-f]{20})$/;

/**
 * The chip technology a read signs under, or null when it cannot carry a record. A Type 2 read is `1`; an
 * NTAG 424 DNA (Type 4, product name containing `424`) is `2`. Web NFC (`source` `webnfc`) never reports `2`:
 * it cannot see the chip's product.
 */
export function tagTechOf(read: { type?: string; chip?: string; source?: string }): TagTech | null {
  if (read.type === 'type2') return TAG_TECH.type2;
  if (read.type === 'type4' && read.source !== 'webnfc' && /424/.test(read.chip ?? ''))
    return TAG_TECH.ntag424;
  return null;
}

const b = (data: Uint8Array): BufferSource => data as BufferSource;

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', b(data)));
}

/**
 * The UID a record is signed over: lower-case hex of 4, 7 or 10 bytes. `lsb` reverses the bytes of a source
 * that reports them least-significant first. An 8-byte UID (ISO 15693) and a 4-byte random ID (`08..`) are
 * refused, so those tags are link-only.
 */
export function canonicalRecordUid(uid: string, order: 'msb' | 'lsb' = 'msb'): string {
  const hex = uid.toLowerCase();
  if (!UID_RE.test(hex) || (order !== 'msb' && order !== 'lsb'))
    throw new TagRecordError('field', 'this tag ID cannot carry a record');
  const canonical = order === 'msb' ? hex : bytesToHex(hexToBytes(hex).reverse());
  if (canonical.length === 8 && canonical.startsWith('08'))
    throw new TagRecordError('field', 'random UID');
  return canonical;
}

export interface RecordContext {
  /** The org's id (UUID text); signed as 16 bytes. */
  orgId: string;
  mode: TagRecordMode;
  tech: TagTech;
  /** Canonical UID (`canonicalRecordUid`). */
  uid: string;
}

/** Live is 0 and test is 1; any other value is refused, so a missing mode never signs or verifies as live. */
function modeByte(mode: unknown): number {
  if (mode === 'live') return 0;
  if (mode === 'test') return 1;
  throw new TagRecordError('field', 'mode is live or test');
}

/** `"PBTR" 01 org(16) mode tech uidLen uid body`, the message that is signed and never stored on the tag. */
export function recordSignedInput(ctx: RecordContext, body: Uint8Array): Uint8Array {
  if (!ORG_RE.test(ctx.orgId)) throw new TagRecordError('field', 'the org id is not a UUID');
  if (ctx.tech !== TAG_TECH.type2 && ctx.tech !== TAG_TECH.ntag424)
    throw new TagRecordError('field', 'unknown chip technology');
  if (ctx.uid !== canonicalRecordUid(ctx.uid))
    throw new TagRecordError('field', 'the UID is not canonical');
  const uid = hexToBytes(ctx.uid);
  if (ctx.tech === TAG_TECH.ntag424 && uid.length !== 7)
    throw new TagRecordError('field', 'a qualified 424 needs a stable seven-byte UID');
  return concat(
    DOMAIN,
    Uint8Array.of(SIGNED_INPUT_VERSION),
    hexToBytes(ctx.orgId.replace(/-/g, '')),
    Uint8Array.of(modeByte(ctx.mode), ctx.tech, uid.length),
    uid,
    body,
  );
}

// Use the full signed context and body as the identity. Retries may have different signatures.
export async function recordId(ctx: RecordContext, body: Uint8Array): Promise<string> {
  return bytesToHex(await sha256(recordSignedInput(ctx, body)));
}

/** Roster subject key: `SHA-256(0x01 || handle)[0..16]` as hex. The binary prefix keeps scanned text out of the store. */
export async function subjectKey(handle: string): Promise<string> {
  if (!HANDLE_HEX.test(handle)) throw new TagRecordError('field', 'a handle is 8 bytes of hex');
  const digest = await sha256(concat(Uint8Array.of(SUBJECT_PREFIX), hexToBytes(handle)));
  return bytesToHex(digest.subarray(0, SUBJECT_KEY_LEN));
}

export const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

export type TagRecordRefusal =
  /** Not a well-formed record, or the context is not one a record can carry: refuse the read. */
  | 'malformed'
  /** The roster has no key for the record's `kid` (rotation, a stale roster) or the key is unusable: request online verification. */
  | 'key'
  /** The algorithm is reserved or does not equal the key's. Fails closed. */
  | 'algorithm'
  /** Signature does not verify (`record.bad`). */
  | 'signature'
  | 'catalog'
  | 'not_started'
  /** Valid signature, past `issued + ttl` (`record.expired`). */
  | 'expired'
  /** The caller's clock is not a finite number, so expiry cannot be judged. */
  | 'clock';

export type TagRecordVerdict =
  | { ok: true; record: ParsedTagRecord; id: string }
  | { ok: false; reason: TagRecordRefusal };

/** The roster's key for a `kid`: its algorithm and a raw uncompressed P-256 point (65 bytes, `04 x y`) or an imported verify key. Null when the roster has none. */
export type TagKeyLookup = (kid: number) => { alg: number; key: Uint8Array | CryptoKey } | null;

export interface VerifyInput extends RecordContext {
  bytes: Uint8Array;
  keys: TagKeyLookup;
  /** Pinned issuer catalog revision and product. An unknown entry invalidates the whole bundle. */
  recognizes: (catalog: number, product: number) => boolean;
  /** The caller's clock floor, ms. Must be finite. */
  nowMs: number;
}

/**
 * Checks a record for a tag reporting this context. The key comes from `keys` by the record's `kid`, and
 * its algorithm must equal the record's. High-s signatures verify, because the record id excludes the
 * signature. Only P-256 verifies. Never throws for
 * a bad key or record: it answers a refusal.
 */
export async function verifyTagRecord(input: VerifyInput): Promise<TagRecordVerdict> {
  if (typeof input.nowMs !== 'number' || !Number.isFinite(input.nowMs))
    return { ok: false, reason: 'clock' };
  const record = tryParseTagRecord(input.bytes);
  if (!record) return { ok: false, reason: 'malformed' };
  const entry = input.keys(record.kid);
  if (!entry) return { ok: false, reason: 'key' };
  if (record.alg !== ALG_P256 || entry.alg !== record.alg)
    return { ok: false, reason: 'algorithm' };
  let message: Uint8Array;
  try {
    message = recordSignedInput(input, record.body);
  } catch (e) {
    if (e instanceof TagRecordError) return { ok: false, reason: 'malformed' };
    throw e;
  }
  let valid: boolean;
  try {
    const key = ArrayBuffer.isView(entry.key)
      ? await crypto.subtle.importKey(
          'raw',
          b(new Uint8Array(entry.key.buffer, entry.key.byteOffset, entry.key.byteLength)),
          P256,
          false,
          ['verify'],
        )
      : entry.key;
    if (
      key.type !== 'public' ||
      key.algorithm.name !== 'ECDSA' ||
      !('namedCurve' in key.algorithm) ||
      key.algorithm.namedCurve !== 'P-256' ||
      !key.usages.includes('verify')
    )
      return { ok: false, reason: 'key' };
    valid = await crypto.subtle.verify(SIGN, key, b(record.sig), b(message));
  } catch {
    return { ok: false, reason: 'key' };
  }
  if (!valid) return { ok: false, reason: 'signature' };
  if (input.nowMs < issuedToMs(record.issued)) return { ok: false, reason: 'not_started' };
  if (input.nowMs >= recordExpiresMs(record)) return { ok: false, reason: 'expired' };
  if (!record.entries.every((e) => input.recognizes(e.catalog, e.product) === true))
    return { ok: false, reason: 'catalog' };
  return { ok: true, record, id: await recordId(input, record.body) };
}
