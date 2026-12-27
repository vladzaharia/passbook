import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  bytesToHex,
  encodeTagRecord,
  hexToBytes,
  issuedToMs,
  parseTagRecord,
  recordExpiresMs,
} from './tag-record.ts';
import { newRecordHandle, signRecordBody } from './tag-record-issue.ts';
import {
  canonicalRecordUid,
  P256,
  recordId,
  recordSignedInput,
  subjectKey,
  type TagKeyLookup,
  tagTechOf,
  type VerifyInput,
  verifyTagRecord,
} from './tag-record-sign.ts';

type Example = (typeof vectors.records)[number];
function example(v: Example): VerifyInput {
  const bytes = hexToBytes(v.bytes);
  const keys: TagKeyLookup = (kid) =>
    kid === 10 ? { alg: 1, key: hexToBytes(v.publicKey) } : null;
  return {
    orgId: v.signedFor.org,
    mode: 'test',
    uid: v.signedFor.uid,
    tech: 1,
    keys,
    recognizes: () => true,
    bytes,
    nowMs: issuedToMs(0x080520),
  };
}
const base = example(vectors.records[0]!);

describe('issuer-bound compact v1 proof', () => {
  it.each(vectors.records)(
    'agrees with independent Node verification of $count entries',
    async (v) => {
      const input = example(v);
      const parsed = parseTagRecord(input.bytes);
      expect(bytesToHex(recordSignedInput(input, parsed.body))).toBe(v.signedInput);
      expect(await recordId(input, parsed.body)).toBe(v.id);
      expect(await verifyTagRecord(input)).toMatchObject({ ok: true, id: v.id });
      const end = recordExpiresMs(parsed);
      expect((await verifyTagRecord({ ...input, nowMs: end - 1 })).ok).toBe(true);
      expect(await verifyTagRecord({ ...input, nowMs: end })).toEqual({
        ok: false,
        reason: 'expired',
      });
      expect(await verifyTagRecord({ ...input, nowMs: input.nowMs - 1 })).toEqual({
        ok: false,
        reason: 'not_started',
      });
    },
  );
  it('requires every product in the trusted issuer catalog', async () => {
    const input = example(vectors.records[1]!);
    const missing = parseTagRecord(input.bytes).entries.at(-1)!;
    expect(
      await verifyTagRecord({
        ...input,
        recognizes: (catalog, product) =>
          catalog !== missing.catalog || product !== missing.product,
      }),
    ).toEqual({ ok: false, reason: 'catalog' });
  });
  it('rejects every one-byte change in the record', async () => {
    for (let i = 0; i < base.bytes.length; i++) {
      const bytes = base.bytes.slice();
      bytes[i] = (bytes[i] ?? 0) ^ 1;
      expect((await verifyTagRecord({ ...base, bytes })).ok, `byte ${i}`).toBe(false);
    }
  });
  it('binds issuer, mode, chip and UID to both the signature and the full digest', async () => {
    const body = parseTagRecord(base.bytes).body;
    const id = await recordId(base, body);
    expect(id).toHaveLength(64);
    for (const altered of [
      { ...base, orgId: '019b76da-a800-7001-8000-000000000002' },
      { ...base, mode: 'live' as const },
      { ...base, tech: 2 as const },
      { ...base, uid: '04123456789abd' },
    ]) {
      expect(await verifyTagRecord(altered)).toEqual({ ok: false, reason: 'signature' });
      expect(await recordId(altered, body)).not.toBe(id);
    }
  });
  it('rejects unknown keys, algorithms, bad contexts, invalid public points and clocks', async () => {
    const noKey = await verifyTagRecord({ ...base, keys: () => null });
    expect(noKey).toEqual({ ok: false, reason: 'key' });
    expect(
      await verifyTagRecord({ ...base, keys: () => ({ alg: 2, key: new Uint8Array(65) }) }),
    ).toEqual({ ok: false, reason: 'algorithm' });
    const hmac = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
      'verify',
    ]);
    for (const key of [new Uint8Array(65), hmac as CryptoKey])
      expect(await verifyTagRecord({ ...base, keys: () => ({ alg: 1, key }) })).toEqual({
        ok: false,
        reason: 'key',
      });
    for (const invalid of [
      { mode: null },
      { orgId: '019b76daa800-7001-8000-000000000001' },
      { uid: '04AAAAAABBBBBB' },
      { uid: '08abc123' },
      { uid: 'aabbccdd', tech: 2 },
      { tech: 3 },
    ])
      expect(await verifyTagRecord({ ...base, ...invalid } as VerifyInput)).toEqual({
        ok: false,
        reason: 'malformed',
      });
    expect(await verifyTagRecord({ ...base, nowMs: Number.NaN })).toEqual({
      ok: false,
      reason: 'clock',
    });
  });
  it('signs only validated bodies with a non-exportable private key and accepts a public key slice', async () => {
    const pair = (await crypto.subtle.generateKey(P256, false, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const exported = await crypto.subtle.exportKey('raw', pair.publicKey);
    if (!(exported instanceof ArrayBuffer)) throw new Error('Expected raw public key bytes');
    const raw = new Uint8Array(exported);
    const buf = new Uint8Array(raw.length + 3);
    buf.set(raw, 2);
    const parsed = parseTagRecord(base.bytes);
    for (const key of [pair.publicKey, buf.subarray(2, -1)]) {
      const sig = await signRecordBody(pair.privateKey, base, parsed.body);
      const input = { ...base, bytes: encodeTagRecord(parsed, sig), keys: () => ({ alg: 1, key }) };
      expect(await verifyTagRecord(input)).toMatchObject({ ok: true, id: vectors.records[0]!.id });
    }
    const open = (await crypto.subtle.generateKey(P256, true, ['sign', 'verify'])) as CryptoKeyPair;
    await expect(signRecordBody(open.privateKey, base, parsed.body)).rejects.toThrow();
    await expect(signRecordBody(pair.privateKey, base, parsed.body.subarray(1))).rejects.toThrow();
  });
});

describe('reader and subject identity', () => {
  it.each(vectors.uids)('$in ($order)', (v) => {
    const convert = () => canonicalRecordUid(v.in, v.order as 'msb' | 'lsb');
    if (v.canonical === null) expect(convert).toThrow();
    else expect(convert()).toBe(v.canonical);
  });
  it('requires positive product information for a 424', () => {
    expect(tagTechOf({ type: 'type2' })).toBe(1);
    expect(tagTechOf({ type: 'type4', chip: 'NTAG 424 DNA', source: 'native' })).toBe(2);
    expect(tagTechOf({ type: 'type4', chip: 'NTAG 424 DNA', source: 'webnfc' })).toBeNull();
    expect(tagTechOf({ type: 'type4' })).toBeNull();
    expect(tagTechOf({ type: 'type5' })).toBeNull();
  });
  it('uses an opaque eight-byte handle and a domain-separated subject lookup', async () => {
    expect(newRecordHandle()).toMatch(/^[0-9a-f]{16}$/);
    const handle = '0818283848586878';
    const digest = await crypto.subtle.digest('SHA-256', hexToBytes(`01${handle}`) as BufferSource);
    expect(await subjectKey(handle)).toBe(bytesToHex(new Uint8Array(digest).slice(0, 16)));
    await expect(subjectKey('ab')).rejects.toThrow();
    await expect(subjectKey('AB'.repeat(8))).rejects.toThrow();
  });
});
