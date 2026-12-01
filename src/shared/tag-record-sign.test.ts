import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  bytesToHex,
  encodeTagRecord,
  hexToBytes,
  parseTagRecord,
  RECORD_EPOCH_MS,
} from './tag-record.ts';
import {
  canonicalRecordUid,
  deriveRecordHandle,
  P256,
  recordId,
  recordSignedInput,
  signRecordBody,
  subjectKey,
  type TagRecordMode,
  type TagTech,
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
const verify = (r: Rec, bytes = hexToBytes(r.bytes)) =>
  verifyTagRecord({
    ...ctxOf(r.verifyAs),
    bytes,
    publicKey,
    keyAlg: r.keyAlg,
    nowMs: r.nowMs,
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
    const v = await verifyTagRecord({ ...ctx, bytes, publicKey: raw, keyAlg: 1, nowMs });
    expect(v.ok).toBe(true);
    const other = await verifyTagRecord({ ...ctx, bytes, publicKey, keyAlg: 1, nowMs });
    expect(other).toEqual({ ok: false, reason: 'signature' });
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
      expect(await subjectKey(handle)).toBe(h.subjectKey);
    },
  );

  it('gives every case its own handle', () => {
    expect(new Set(vectors.handles.map((h) => h.handle)).size).toBe(vectors.handles.length);
  });
});
