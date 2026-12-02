import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  bytesToHex,
  encodeTagRecord,
  hexToBytes,
  parseTagRecord,
  RECORD_EPOCH_MS,
} from './tag-record.ts';
import { deriveRecordHandle, signRecordBody } from './tag-record-issue.ts';
import {
  canonicalRecordUid,
  P256,
  recordId,
  recordSignedInput,
  subjectKey,
  type TagKeyLookup,
  type TagRecordMode,
  type TagTech,
  tagTechOf,
  verifyTagRecord,
} from './tag-record-sign.ts';

const publicKey = hexToBytes(vectors.testKey.publicKey);
type Rec = (typeof vectors.records)[number];
const ctxOf = (c: { org: string; mode: string; tech: number; uid: string }) => ({
  orgId: c.org,
  mode: c.mode as TagRecordMode,
  tech: c.tech as TagTech,
  uid: c.uid,
});
const keysFor =
  (alg: number | null, key: Uint8Array | CryptoKey = publicKey): TagKeyLookup =>
  () =>
    ({ alg, key }) as ReturnType<TagKeyLookup>;
const verify = (r: Rec, bytes = hexToBytes(r.bytes)) =>
  verifyTagRecord({
    ...ctxOf(r.verifyAs),
    bytes,
    keys: (r as { keyKnown?: boolean }).keyKnown === false ? () => null : keysFor(r.keyAlg),
    nowMs: r.nowMs ?? Number.NaN,
  });

describe('tag record verify vectors', () => {
  it.each(vectors.records.map((r) => [r.name, r] as const))('%s', async (_n, r) => {
    const v = await verify(r);
    if (r.expect === 'ok') {
      expect(v.ok).toBe(true);
      if (v.ok) expect(v.id).toBe(r.id);
    } else {
      expect(v).toEqual({ ok: false, reason: r.expect });
    }
  });

  it.each(vectors.records.filter((r) => r.signedFor).map((r) => [r.name, r] as const))(
    'signed input and id of %s',
    async (_n, r) => {
      if (r.expect === 'malformed' || r.name.startsWith('tampered')) return;
      const rec = parseTagRecord(hexToBytes(r.bytes));
      expect(bytesToHex(recordSignedInput(ctxOf(r.signedFor), rec.body))).toBe(r.signedInput);
      expect(await recordId(rec.body)).toBe(r.id);
    },
  );

  it('any single-byte change to a valid record stops it verifying', async () => {
    const r = vectors.records[0] as Rec;
    const good = hexToBytes(r.bytes);
    for (let i = 0; i < good.length; i++) {
      const bad = Uint8Array.from(good);
      bad[i] = (bad[i] as number) ^ 0x01;
      expect((await verify(r, bad)).ok, `byte ${i}`).toBe(false);
    }
  });

  it('keeps one record id for the low-s and high-s signatures', () => {
    expect(vectors.recordIdIgnoresSignature.high).toBe(vectors.recordIdIgnoresSignature.low);
  });

  it('signs and verifies with WebCrypto', async () => {
    const pair = (await crypto.subtle.generateKey(P256, true, ['sign', 'verify'])) as CryptoKeyPair;
    const raw = new Uint8Array(
      (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer,
    );
    const ctx = ctxOf((vectors.records[0] as Rec).signedFor);
    const base = parseTagRecord(hexToBytes((vectors.records[0] as Rec).bytes));
    const sig = await signRecordBody(pair.privateKey, ctx, base.body);
    const bytes = encodeTagRecord(base, sig);
    const nowMs = RECORD_EPOCH_MS + (base.issued + 60) * 60_000;
    const v = await verifyTagRecord({ ...ctx, bytes, keys: keysFor(1, raw), nowMs });
    expect(v.ok).toBe(true);
    const other = await verifyTagRecord({ ...ctx, bytes, keys: keysFor(1), nowMs });
    expect(other).toEqual({ ok: false, reason: 'signature' });
  });

  it('answers a refusal, never a throw, for a key of the wrong type', async () => {
    const pair = (await crypto.subtle.generateKey(P256, true, ['sign', 'verify'])) as CryptoKeyPair;
    const hmac = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign']);
    const r = vectors.records[0] as Rec;
    const input = {
      ...ctxOf(r.verifyAs),
      bytes: hexToBytes(r.bytes),
      nowMs: r.nowMs ?? Number.NaN,
    };
    for (const key of [pair.privateKey, hmac as CryptoKey, new Uint8Array(3)])
      expect(await verifyTagRecord({ ...input, keys: keysFor(1, key) })).toEqual({
        ok: false,
        reason: 'key',
      });
  });

  it('takes the key from a typed array of another view (a Buffer-like slice)', async () => {
    const r = vectors.records[0] as Rec;
    const padded = new Uint8Array(publicKey.length + 4);
    padded.set(publicKey, 2);
    const key = padded.subarray(2, 2 + publicKey.length);
    const v = await verifyTagRecord({
      ...ctxOf(r.verifyAs),
      bytes: hexToBytes(r.bytes),
      keys: keysFor(1, key),
      nowMs: r.nowMs ?? Number.NaN,
    });
    expect(v.ok).toBe(true);
  });

  it('refuses a clock that is not finite, and any mode that is not live or test', async () => {
    const r = vectors.records[0] as Rec;
    const base = { ...ctxOf(r.verifyAs), bytes: hexToBytes(r.bytes), keys: keysFor(1) };
    for (const nowMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(await verifyTagRecord({ ...base, nowMs })).toEqual({ ok: false, reason: 'clock' });
    const noMode = {
      ...base,
      mode: undefined as unknown as TagRecordMode,
      nowMs: r.nowMs ?? Number.NaN,
    };
    expect(await verifyTagRecord(noMode)).toEqual({ ok: false, reason: 'malformed' });
    await expect(
      deriveRecordHandle(new Uint8Array(32), {
        orgId: r.verifyAs.org,
        mode: 'prod' as TagRecordMode,
        tagId: 't',
        scope: 'pass',
        subjectId: 's',
      }),
    ).rejects.toThrow();
  });

  it('checks subject key input and maps a read to its chip technology', async () => {
    await expect(subjectKey('ab')).rejects.toThrow();
    await expect(subjectKey('AB'.repeat(8))).rejects.toThrow();
    expect(tagTechOf({ type: 'type2' })).toBe(1);
    expect(tagTechOf({ type: 'type4', chip: 'NTAG 424 DNA', source: 'native' })).toBe(2);
    expect(tagTechOf({ type: 'type4', chip: 'NTAG 424 DNA', source: 'webnfc' })).toBeNull();
    expect(tagTechOf({ type: 'type4' })).toBeNull();
    expect(tagTechOf({ type: 'type5' })).toBeNull();
  });
});

describe('record UIDs and handles', () => {
  it.each(vectors.uids.map((u) => [`${u.in} ${u.order}`, u] as const))('uid %s', (_n, u) => {
    const order = u.order as 'msb' | 'lsb';
    if (u.canonical === null) expect(() => canonicalRecordUid(u.in, order)).toThrow();
    else expect(canonicalRecordUid(u.in, order)).toBe(u.canonical);
  });

  it.each(vectors.handles.map((h) => [`${h.tagId} ${h.scope} ${h.subjectId}`, h] as const))(
    'handle %s',
    async (_n, h) => {
      const handle = await deriveRecordHandle(hexToBytes(vectors.handleKey), {
        orgId: h.orgId,
        mode: h.mode as TagRecordMode,
        tagId: h.tagId,
        scope: h.scope as 'pass' | 'user',
        subjectId: h.subjectId,
      });
      expect(handle).toBe(h.handle);
      expect(await subjectKey(handle)).toBe(h.subjectLookup);
    },
  );

  it('gives every case its own handle', () => {
    expect(new Set(vectors.handles.map((h) => h.handle)).size).toBe(vectors.handles.length);
  });
});
