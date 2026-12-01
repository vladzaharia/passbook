// Independent generator for test/vectors/rolling-code.json. Uses node:crypto only, not src/shared/rolling-code.ts.
// Regenerate: node tools/gen-rolling-vectors.mjs > test/vectors/rolling-code.json && npx biome check --write test/vectors/rolling-code.json
import { createHash, createHmac } from 'node:crypto';

const master = Buffer.from(
  '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  'hex',
);
const h = (k, d) => createHmac('sha256', k).update(d).digest();
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (b) => {
  let bits = '';
  for (const x of b) bits += x.toString(2).padStart(8, '0');
  let o = '';
  for (let i = 0; i < bits.length; i += 5)
    o += B[Number.parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return o;
};
const totp = (key, step) => {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(step));
  const x = createHmac('sha1', key).update(m).digest();
  const o = x[19] & 15;
  return String((x.readUInt32BE(o) & 0x7fffffff) % 1e8).padStart(8, '0');
};
const lp = (t) => {
  const b = Buffer.from(t, 'utf8');
  const l = Buffer.alloc(2);
  l.writeUInt16BE(b.length);
  return Buffer.concat([l, b]);
};
const passId = '0192f0a0-0000-7000-8000-000000000001';
const seed = 'seed-one';
const handle = b32(
  h(h(master, 'rolling-handle.v1'), Buffer.concat([lp(passId), lp(seed)])).subarray(0, 16),
);
const key = (c) =>
  h(
    h(master, 'rolling-totp.v1'),
    Buffer.concat([lp(passId), lp(seed), Buffer.from([c.charCodeAt(0)])]),
  ).subarray(0, 20);
const rfc = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000].map((t) => ({
  timeS: t,
  value: totp(Buffer.from('12345678901234567890'), Math.floor(t / 30)),
}));
const per = { G: 300, W: 300, S: 1800, A: 1800 };
const base = 1800000000000;
const times = [base, base + 299999, base + 300000, base + 389999, base + 390000];
const messages = [];
for (const c of 'GSAW')
  for (const now of times) {
    const step = Math.floor(now / (per[c] * 1000));
    const value = totp(key(c), step);
    messages.push({
      channel: c,
      nowMs: now,
      intervalS: 300,
      step,
      value,
      message: `PBR1${c}${handle}${value}`,
    });
  }
const stepsAt = {};
for (const c of 'GAW') {
  const cur = Math.floor(base / (per[c] * 1000));
  stepsAt[c] = [-4, -3, -2, -1, 0, 1, 2].map((d) => ({ delta: d, value: totp(key(c), cur + d) }));
}
const g = messages[0].message;
const w = messages.find((m) => m.channel === 'W').message;
const parse = {
  accept: [g, messages[5].message],
  refuse: [
    g.slice(0, 38),
    `${g}0`,
    g.replace('PBR1', 'pbr1'),
    g.replace('PBR1G', 'PBR1X'),
    `${g.slice(0, -1)}a`,
    `${g.slice(0, 10)}a${g.slice(11)}`,
    '',
    ` ${g.slice(1)}`,
  ],
};
const cl = (input, kind, channel, credentialAllowed) => ({
  input,
  kind,
  channel,
  credentialAllowed,
});
const classify = [
  cl(g, 'rolling', 'G', true),
  cl(`]Q1${g}`, 'rolling', 'G', true),
  cl(`${g}\r\n`, 'rolling', 'G', true),
  cl(`\t${g}\t`, 'rolling', 'G', true),
  cl(`   ${g}`, 'rolling', 'G', true),
  cl(`${g}\u0000`, 'rolling', 'G', true),
  cl(g.toLowerCase(), 'rolling', 'G', true),
  cl(w, 'rolling', 'W', false),
  cl(`]Q1${w}`, 'rolling', 'W', false),
  cl(`${w}\r\n`, 'rolling', 'W', false),
  cl(`\t${w}`, 'rolling', 'W', false),
  cl(w.toLowerCase(), 'rolling', 'W', false),
  cl(`https://example.test/x?c=${g}`, 'rolling', 'G', false),
  cl(`\u0003enU${g}`, 'rolling', 'G', false),
  cl(`${g}0`, 'not-rolling', null, false),
  cl('hello', 'not-rolling', null, false),
  cl('', 'not-rolling', null, false),
  cl('A'.repeat(513), 'not-rolling', null, false),
];
const marks = [
  ['access', 5, 5, true],
  ['access', 1, 5, true],
  ['credential', 5, 5, false],
  ['credential', 4, 5, false],
  ['credential', 6, 5, true],
  ['credential', 0, null, true],
].map(([use, step, mark, allows]) => ({ use, step, mark, allows }));
console.log(
  JSON.stringify(
    {
      _regenerate:
        'node tools/gen-rolling-vectors.mjs > test/vectors/rolling-code.json && npx biome check --write test/vectors/rolling-code.json',
      parse,
      classify,
      marks,
      masterHex: master.toString('hex'),
      passId,
      seed,
      handle,
      handleRef: `h1:${h(h(master, 'rolling-ref.v1'), handle).toString('hex')}`,
      rosterHash: createHash('sha256').update(`r:${handle}`).digest('hex').slice(0, 32),
      keys: Object.fromEntries([...'GSAW'].map((c) => [c, key(c).toString('hex')])),
      rfc6238: rfc,
      messages,
      baseMs: base,
      stepsAt,
    },
    null,
    1,
  ),
);
