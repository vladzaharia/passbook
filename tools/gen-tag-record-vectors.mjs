// Independent compact v1 examples. Only the precomputed public points and signatures are retained.
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const context = '5042545201019b76daa8007001800000000000000101010704123456789abc';
const signedFor = {
  org: '019b76da-a800-7001-8000-000000000001',
  mode: 'test',
  tech: 1,
  uid: '04123456789abc',
};
function record(count, serial, publicKey, signature) {
  const header = Buffer.from('110a000805201800000818283848586878', 'hex');
  header[2] = count - 1;
  header.writeUInt16BE(serial, 7);
  const entries = Buffer.alloc(7 * count);
  for (let i = 0; i < count; i++) {
    entries.set([1, 0, 23, 0, i + 9, 0, 10], i * 7);
  }
  const body = Buffer.concat([header, entries]).toString('hex');
  const signedInput = context + body;
  const point = Buffer.from(publicKey, 'hex');
  const key = createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  });
  if (
    !verify(
      'sha256',
      Buffer.from(signedInput, 'hex'),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'hex'),
    )
  )
    throw new Error('Published compact v1 example does not verify');
  return {
    count,
    signedFor,
    publicKey,
    bytes: body + signature,
    signedInput,
    id: createHash('sha256').update(Buffer.from(signedInput, 'hex')).digest('hex'),
  };
}
const records = [
  record(
    1,
    11,
    '04446fddadf5f8608e9a0a1080ce5366f613abb32f8461d17d1cacaedf8663f6d6beb2fd9ae251278c22790e45291e18d58ce2f4c0b3e28e10e9292b09f883bd9c',
    'ca042db5b661f8269451e32ab4d0c41ac5b30eec2aee20fa166414b44017658f0859fa66a42dee8aebd4a16c19c80d215e4e67f5d0d5107be626721fea6e6532',
  ),
  record(
    8,
    12,
    '04bc8c268a52aebb830a5a1b32da5d8f240b8970ec2eb5f5af51b05367035e5e80e9d3f6510b49bac8469ca164ae7e1a806cb938c6eba2ea06be4950edff5d9a38',
    '17427a3d350ea39e7573994b798447a51ec9d4fe5c78cc1b88d65c52df43a52e1b7fd06cdfede3a7a91e3117d92e9a9a0e9066b45090ff896f29429e521e4ec9',
  ),
];
const uids = [
  { in: '04A1B2C3D4E5F6', order: 'msb', canonical: '04a1b2c3d4e5f6' },
  { in: 'd4c3b2a1', order: 'lsb', canonical: 'a1b2c3d4' },
  { in: '0123456789abcdef0123', order: 'msb', canonical: '0123456789abcdef0123' },
  { in: 'e0aabbccddeeff00', order: 'msb', canonical: null },
  { in: '08a1b2c3', order: 'msb', canonical: null },
  { in: 'c3b2a108', order: 'lsb', canonical: null },
  { in: 'a1b2c3', order: 'msb', canonical: null },
  { in: 'zz04a1b2c3d4e5', order: 'msb', canonical: null },
];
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
  epochMs: Date.UTC(2026, 0, 1),
  records,
  uids,
  chooseFollow,
  chooseOutcomes,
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
