// Independent generator for test/vectors/tag-record.json. Uses node:crypto only, not src/shared/tag-record*.ts.
// Regenerate: node tools/gen-tag-record-vectors.mjs; --check compares only. (writes the file, formatted with biome; same bytes every run)
// The key pair is a TEST key derived from a label. It is public here and is never used anywhere else.

import { execFileSync } from 'node:child_process';
import { createECDH, createHash, createHmac, createPublicKey, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const sha = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const big = (b) => BigInt(`0x${b.toString('hex') || '0'}`);
const be32 = (x) => Buffer.from(x.toString(16).padStart(64, '0'), 'hex');
const inv = (a, m) => {
  let [r0, r1, t0, t1] = [m, a % m, 0n, 1n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return ((t0 % m) + m) % m;
};

const keyLabel = 'passbook tag-record TEST key 1, never used anywhere else';
const d = (big(sha(Buffer.from(keyLabel))) % (N - 1n)) + 1n;
const ecdh = createECDH('prime256v1');
ecdh.setPrivateKey(be32(d));
const pub = ecdh.getPublicKey(); // 65 bytes, 04 x y
const pubKey = createPublicKey({
  key: {
    kty: 'EC',
    crv: 'P-256',
    x: pub.subarray(1, 33).toString('base64url'),
    y: pub.subarray(33).toString('base64url'),
  },
  format: 'jwk',
});

// Deterministic ECDSA (nonce from the key, the message and a counter), low-s unless asked. Test key only.
function sign(message, { high = false } = {}) {
  const z = big(sha(message));
  for (let i = 0; ; i++) {
    const k =
      (big(createHmac('sha256', be32(d)).update(sha(message)).update(Buffer.of(i)).digest()) %
        (N - 1n)) +
      1n;
    const e = createECDH('prime256v1');
    e.setPrivateKey(be32(k));
    const r = big(e.getPublicKey().subarray(1, 33)) % N;
    let s = (inv(k, N) * ((z + r * d) % N)) % N;
    if (r === 0n || s === 0n) continue;
    if (s > N / 2n) s = N - s;
    if (high) s = N - s;
    return Buffer.concat([be32(r), be32(s)]);
  }
}
const check = (message, sig) =>
  verify('sha256', message, { key: pubKey, dsaEncoding: 'ieee-p1363' }, sig);

const EPOCH = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;
const orgA = '0192f0a0-0000-7000-8000-00000000a001';
const orgB = '0192f0a0-0000-7000-8000-00000000b002';
const uid7 = '04a1b2c3d4e5f6';
const uid4 = 'a1b2c3d4';
const uid10 = '0123456789abcdef0123';
const issued = 1_000_000; // minutes since the epoch
const issuedMs = EPOCH + issued * 60_000;
const hs = (n) =>
  Array.from({ length: n }, (_, i) => `${(0x10 + i).toString(16)}${'ab'.repeat(7)}${i}`);

function body({ alg = 1, kid = 3, scope = 'pass', ttl = 90, serial = 7, handles }) {
  const b = Buffer.alloc(9 + 8 * handles.length);
  b[0] = (1 << 4) | alg;
  b[1] = kid;
  b[2] = (scope === 'person' ? 1 : 0) | ((handles.length - 1) << 1);
  b.writeUIntBE(issued, 3, 3);
  b[6] = ttl;
  b.writeUInt16BE(serial, 7);
  for (const [i, h] of handles.entries()) Buffer.from(h, 'hex').copy(b, 9 + 8 * i);
  return b;
}
const signedInput = ({ org, mode, tech, uid }, bd) => {
  const u = Buffer.from(uid, 'hex');
  return Buffer.concat([
    Buffer.from('PBTR'),
    Buffer.of(1),
    Buffer.from(org.replace(/-/g, ''), 'hex'),
    Buffer.of(mode === 'test' ? 1 : 0, tech, u.length),
    u,
    bd,
  ]);
};
const recordId = (bd) => sha(bd).subarray(0, 16).toString('hex');
const ctxA = { org: orgA, mode: 'live', tech: 1, uid: uid7 };

const records = [];
function add(
  name,
  spec,
  { ctx = ctxA, high = false, mutate, verifyAs = {}, now = issuedMs + DAY, expect, extra },
) {
  const bd = body(spec);
  const sig = sign(signedInput(ctx, bd), { high });
  if (!check(signedInput(ctx, bd), sig)) throw new Error(`self-check failed: ${name}`);
  let bytes = Buffer.concat([bd, sig]);
  if (mutate) bytes = mutate(bytes);
  records.push({
    name,
    bytes: bytes.toString('hex'),
    signedInput: signedInput(ctx, bd).toString('hex'),
    id: recordId(bd),
    signedFor: ctx,
    verifyAs: { ...ctx, ...verifyAs },
    keyAlg: verifyAs.keyAlg ?? 1,
    nowMs: now,
    expect,
    ...extra,
  });
}
const flip =
  (i, bit = 1) =>
  (bytes) => {
    const c = Buffer.from(bytes);
    c[i] ^= bit;
    return c;
  };

add('one handle', { handles: hs(1) }, { expect: 'ok' });
add('eight handles', { handles: hs(8), scope: 'person' }, { expect: 'ok' });
add('ttl 30', { handles: hs(1), ttl: 30 }, { expect: 'ok' });
add('ttl 255', { handles: hs(2), ttl: 255, serial: 65535, kid: 255 }, { expect: 'ok' });
add('4 byte uid', { handles: hs(1) }, { ctx: { ...ctxA, uid: uid4 }, expect: 'ok' });
add('10 byte uid', { handles: hs(1) }, { ctx: { ...ctxA, uid: uid10 }, expect: 'ok' });
add('ntag 424 record', { handles: hs(1) }, { ctx: { ...ctxA, tech: 2 }, expect: 'ok' });
add('test mode', { handles: hs(1) }, { ctx: { ...ctxA, mode: 'test' }, expect: 'ok' });
add(
  'valid at the last minute of its ttl',
  { handles: hs(1), ttl: 30 },
  { now: issuedMs + 30 * DAY, expect: 'ok' },
);
add('expired', { handles: hs(1), ttl: 30 }, { now: issuedMs + 30 * DAY + 1, expect: 'expired' });
add(
  'different uid',
  { handles: hs(1) },
  { verifyAs: { uid: '04a1b2c3d4e5f7' }, expect: 'signature' },
);
add('different chip type', { handles: hs(1) }, { verifyAs: { tech: 2 }, expect: 'signature' });
add('different org', { handles: hs(1) }, { verifyAs: { org: orgB }, expect: 'signature' });
add('different mode', { handles: hs(1) }, { verifyAs: { mode: 'test' }, expect: 'signature' });
add('tampered handle', { handles: hs(2) }, { mutate: flip(12), expect: 'signature' });
add('tampered kid', { handles: hs(1) }, { mutate: flip(1), expect: 'signature' });
add('tampered signature', { handles: hs(1) }, { mutate: flip(9 + 8 + 5), expect: 'signature' });
add('high s', { handles: hs(1) }, { high: true, expect: 'ok' });
add(
  'ed25519 number is reserved',
  { handles: hs(1), alg: 2 },
  { verifyAs: { keyAlg: 2 }, expect: 'algorithm' },
);
add(
  'algorithm differs from the key',
  { handles: hs(1) },
  { verifyAs: { keyAlg: 2 }, expect: 'algorithm' },
);
add(
  'truncated',
  { handles: hs(1) },
  { mutate: (b) => b.subarray(0, b.length - 1), expect: 'malformed' },
);
// Verifier API cases: an unknown key id is `key`, not `signature`; a missing key algorithm is refused; a clock
// that is not a finite number (null here; the test passes NaN) is refused, never skipping the expiry check.
add('key id not in the roster', { handles: hs(1) }, { extra: { keyKnown: false }, expect: 'key' });
add('key algorithm missing', { handles: hs(1) }, { extra: { keyAlg: null }, expect: 'algorithm' });
add('clock is not a number', { handles: hs(1) }, { now: null, expect: 'clock' });
add(
  'clock is not a number, expired record',
  { handles: hs(1), ttl: 30 },
  { now: null, expect: 'clock' },
);
const highRecord = records.find((r) => r.name === 'high s');
const lowRecord = records.find((r) => r.name === 'one handle');
if (highRecord.id !== lowRecord.id) throw new Error('high s must keep the record id');

const valid = Buffer.from(lowRecord.bytes, 'hex');
const refusal = (name, mutate, code) => ({
  name,
  bytes: mutate(Buffer.from(valid)).toString('hex'),
  code,
});
const withByte = (i, v) => (b) => {
  b[i] = v;
  return b;
};
const refusals = [
  refusal('empty', () => Buffer.alloc(0), 'length'),
  refusal('one byte short', (b) => b.subarray(0, -1), 'length'),
  refusal('trailing byte', (b) => Buffer.concat([b, Buffer.of(0)]), 'length'),
  refusal('header only', (b) => b.subarray(0, 9), 'length'),
  refusal('version 0', withByte(0, 0x01), 'version'),
  refusal('version 2', withByte(0, 0x21), 'version'),
  refusal('algorithm 0', withByte(0, 0x10), 'algorithm'),
  refusal('algorithm 3', withByte(0, 0x13), 'algorithm'),
  refusal('algorithm 15', withByte(0, 0x1f), 'algorithm'),
  refusal('reserved flag bit 4', withByte(2, 0x10), 'flags'),
  refusal('reserved flag bit 7', withByte(2, 0x80), 'flags'),
  refusal('handle count says 2, one present', withByte(2, 0x02), 'length'),
  refusal('handle count says 8, one present', withByte(2, 0x0e), 'length'),
  refusal('ttl 0', withByte(6, 0), 'ttl'),
  refusal('ttl 31', withByte(6, 31), 'ttl'),
  refusal('ttl 256 bucket missing', withByte(6, 254), 'ttl'),
];
const dup = Buffer.concat([body({ handles: [hs(1)[0], hs(1)[0]] }), Buffer.alloc(64)]);
refusals.push({ name: 'the same handle twice', bytes: dup.toString('hex'), code: 'handles' });
// Nine handles: n-1 would need 4 bits; the length check refuses what the flags cannot say.
refusals.push({
  name: 'nine handles worth of bytes',
  bytes: Buffer.concat([valid.subarray(0, 9), Buffer.alloc(9 * 8 + 64)]).toString('hex'),
  code: 'length',
});

// Fit: every chip, n = 1..8, link record 45 bytes (96 for a 424 SUN record).
const chips = {
  mf0ul11: 0x0f,
  mf0ul21: 0x23,
  ntag213: 0x27,
  mf0ulc: 0x27,
  ntag215: 0x81,
  ntag216: 0xe1,
};
const fit = [];
const fitFor = (chip, userBytes, framing, link) => {
  const room = userBytes - framing - link;
  const max = Math.max(0, Math.min(8, Math.floor((room - 76) / 8)));
  fit.push({
    chip,
    linkBytes: link,
    userBytes,
    max,
    fits: Array.from({ length: 8 }, (_, i) => i + 1 <= max),
  });
};
for (const [chip, last] of Object.entries(chips)) fitFor(chip, (last - 4 + 1) * 4, 3, 45);
fitFor('ntag424', 256, 2, 96);
fitFor('ntag424', 256, 2, 45);
fitFor('ntag424', 256, 2, 99); // the SUN link of a 424 is 99 bytes
fitFor('ntag213', 144, 3, 53); // a longer link leaves room for fewer handles

const uids = [
  { in: '04A1B2C3D4E5F6', order: 'msb', canonical: '04a1b2c3d4e5f6' },
  { in: 'F6E5D4C3B2A104', order: 'lsb', canonical: '04a1b2c3d4e5f6' },
  { in: 'a1b2c3d4', order: 'msb', canonical: 'a1b2c3d4' },
  { in: 'd4c3b2a1', order: 'lsb', canonical: 'a1b2c3d4' },
  { in: uid10, order: 'msb', canonical: uid10 },
  { in: 'e0aabbccddeeff00', order: 'msb', canonical: null },
  { in: '08a1b2c3', order: 'msb', canonical: null },
  { in: 'a1b2c3', order: 'msb', canonical: null },
  { in: 'zz04a1b2c3d4e5', order: 'msb', canonical: null },
];

// Handles: HMAC-SHA256(key, JSON [orgId, mode, tagId, scope, subjectId])[0..8]; subject key SHA-256(01 || handle)[0..16].
const handleKey = Buffer.from('a0'.repeat(32), 'hex');
const handleOf = (a) =>
  createHmac('sha256', handleKey).update(JSON.stringify(a)).digest().subarray(0, 8).toString('hex');
const base = [orgA, 'live', 'tag-1', 'pass', 'pass-1'];
const handleCases = [
  base,
  [orgB, 'live', 'tag-1', 'pass', 'pass-1'],
  [orgA, 'test', 'tag-1', 'pass', 'pass-1'],
  [orgA, 'live', 'tag-2', 'pass', 'pass-1'],
  [orgA, 'live', 'tag-1', 'user', 'pass-1'],
  [orgA, 'live', 'tag-1', 'pass', 'pass-2'],
  // Field boundaries: the same characters split differently give different handles.
  [orgA, 'live', 'tag-1', 'pass', 'pass-1x'],
  [orgA, 'live', 'tag-1p', 'ass', 'pass-1'],
  [orgA, 'live', 'tag', '-1pass', 'pass-1'],
].map((a) => {
  const handle = handleOf(a);
  return {
    orgId: a[0],
    mode: a[1],
    tagId: a[2],
    scope: a[3],
    subjectId: a[4],
    handle,
    subjectLookup: sha(Buffer.of(1), Buffer.from(handle, 'hex')).subarray(0, 16).toString('hex'),
  };
});

// Follow-up to a `choose` outcome: chooseOf and choice come together, never with passId; choice is 0..7.
const chooseId = '0192f0a0-0000-7000-8000-00000000c003';
const chooseFollow = [
  { name: 'no follow-up', input: {}, ok: true },
  { name: 'a pinned pass', input: { passId: chooseId }, ok: true },
  { name: 'chooseOf and choice', input: { chooseOf: chooseId, choice: 0 }, ok: true },
  { name: 'last candidate', input: { chooseOf: chooseId, choice: 7 }, ok: true },
  { name: 'chooseOf alone', input: { chooseOf: chooseId }, ok: false },
  { name: 'choice alone', input: { choice: 1 }, ok: false },
  {
    name: 'chooseOf, choice and passId',
    input: { chooseOf: chooseId, choice: 1, passId: chooseId },
    ok: false,
  },
  { name: 'choice 8', input: { chooseOf: chooseId, choice: 8 }, ok: false },
  { name: 'choice -1', input: { chooseOf: chooseId, choice: -1 }, ok: false },
  { name: 'choice 1.5', input: { chooseOf: chooseId, choice: 1.5 }, ok: false },
];
// A `choose` outcome is a non-overridable heads_up with a reason and no action; candidates are indexed 0..n-1.
const chooseOutcomes = [
  {
    name: 'heads_up, no action',
    kind: 'heads_up',
    overridable: false,
    action: false,
    indexes: [0, 1],
    ok: true,
  },
  { name: 'kind ok', kind: 'ok', overridable: false, action: false, indexes: [0, 1], ok: false },
  {
    name: 'overridable',
    kind: 'heads_up',
    overridable: true,
    action: false,
    indexes: [0, 1],
    ok: false,
  },
  {
    name: 'carries an action',
    kind: 'heads_up',
    overridable: false,
    action: true,
    indexes: [0, 1],
    ok: false,
  },
  {
    name: 'indexes repeat',
    kind: 'heads_up',
    overridable: false,
    action: false,
    indexes: [0, 0],
    ok: false,
  },
  {
    name: 'indexes out of order',
    kind: 'heads_up',
    overridable: false,
    action: false,
    indexes: [1, 0],
    ok: false,
  },
  {
    name: 'indexes skip',
    kind: 'heads_up',
    overridable: false,
    action: false,
    indexes: [0, 2],
    ok: false,
  },
];

const out = {
  version: 1,
  note: 'Answers every implementation of the on-tag record must give (design work/tag-records/design.md). bytes, signedInput and id are hex. verifyAs is what the verifier sees (org, mode, tech, canonical uid); keyAlg the algorithm the roster names for the kid; expect ok, expired, signature, algorithm, key, clock or malformed; keyKnown false means the roster has no key for the kid, keyAlg null that the roster names no algorithm, nowMs null a clock that is not a number. Generated by tools/gen-tag-record-vectors.mjs.',
  testKey: {
    label: 'TEST key: derived from a public label, committed here, never used anywhere else.',
    derivedFrom: keyLabel,
    publicKey: pub.toString('hex'),
    d: be32(d).toString('hex'),
  },
  epochMs: EPOCH,
  records,
  refusals,
  fit,
  uids,
  handleKey: handleKey.toString('hex'),
  handles: handleCases,
  chooseFollow,
  chooseOutcomes,
  recordIdIgnoresSignature: { high: highRecord.id, low: lowRecord.id },
};

const text = execFileSync(
  'npx',
  ['biome', 'format', '--stdin-file-path=test/vectors/tag-record.json'],
  { input: JSON.stringify(out, null, 2), encoding: 'utf8' },
);
if (process.argv.includes('--check')) {
  if (readFileSync('test/vectors/tag-record.json', 'utf8') !== text) {
    console.error(
      'test/vectors/tag-record.json is stale: run node tools/gen-tag-record-vectors.mjs',
    );
    process.exit(1);
  }
} else writeFileSync('test/vectors/tag-record.json', text);
