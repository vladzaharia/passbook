// Generator for test/vectors/tag-write.json: Basic Type 2 tag writes that Swift, Java and the TypeScript
// writer (src/web/scan/input/tag-write) must all produce. Frames are hex, in send order; each write frame
// answers `0A` (ACK) and each read answers 16 bytes. Memory is simulated here from the frames themselves.
// Regenerate: node tools/gen-tag-write-vectors.mjs; verify: node tools/gen-tag-write-vectors.mjs --check
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { TYPE2_CHIPS } from '../src/shared/contracts/reader-allow-write.ts';
import { planType2Lock } from '../src/web/scan/input/tag-write/lock-plan.ts';
import {
  ndefTlv,
  tagLinkUri,
  type2UserBytes,
  uriRecord,
} from '../src/web/scan/input/tag-write/ndef.ts';
import { compareReadBack, planType2Write } from '../src/web/scan/input/tag-write/write-type2.ts';

const file = 'test/vectors/tag-write.json';
const BASE = 'https://passbook.mobile';
const REF = 'AbCdEfGhIjKlMnOpQrStUv';
const PASSWORD = { pwd: 'A1B2C3D4', pack: 'E5F6' };
const CFG = { cfg0: [0x04, 0, 0, 0xff], cfg1: [0xc3, 0x05, 0, 0] };

const hex = (b) =>
  b
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
const bytes = (h) => (h.match(/../g) ?? []).map((x) => Number.parseInt(x, 16));

const refOfLength = (n) => REF.padEnd(n, 'x').slice(0, n);
const tlvLen = (n) => ndefTlv([uriRecord(tagLinkUri(BASE, refOfLength(n)))]).length;

/** Longest ref whose message fits `size` bytes exactly, or null when no length lands on it. */
function refForSize(size) {
  for (let n = 1; n < 1200; n++) if (tlvLen(n) === size) return refOfLength(n);
  return null;
}

/** What the tag answers: reads return 16 bytes from a memory seeded with `0xEE` and the plan's writes. */
function respond(frames, readFrames, zero = []) {
  const mem = new Map();
  for (const f of frames) {
    const b = bytes(f);
    mem.set(b[1], b.slice(2, 6));
  }
  for (const p of zero) mem.set(p, [0, 0, 0, 0]);
  const read = (start) =>
    hex([0, 1, 2, 3].flatMap((i) => mem.get(start + i) ?? [0xee, 0xee, 0xee, 0xee]));
  return { acks: frames.map(() => '0A'), reads: readFrames.map((f) => read(bytes(f)[1])) };
}

function writeCase(name, chip, uri, tag, extra = {}) {
  const user = type2UserBytes(chip);
  const cc = [0xe1, 0x10, Math.floor(user / 8), 0];
  const r = planType2Write({ chip, cc, records: [uriRecord(uri)] });
  const base = { name, chip, cc: hex(cc), uri, tag };
  if (!r.ok) return { ...base, refused: r.reason, need: r.need, have: r.have };
  const { plan } = r;
  const { acks, reads } = respond(
    plan.frames,
    plan.readBack.reads.map((x) => x.frame),
  );
  const out = {
    ...base,
    frames: plan.frames,
    responses: acks,
    readBack: {
      reads: plan.readBack.reads.map((x) => x.frame),
      expect: plan.readBack.expect,
      responses: reads,
      mismatch: null,
    },
    ...extra,
  };
  if (compareReadBack(plan.readBack, reads) !== null)
    throw new Error(`${name}: own read-back differs`);
  return out;
}

function lockCase(name, chip, lock, input) {
  const r = planType2Lock({ chip, lock, ...input });
  const base = { name, chip, lock, input: { ...input } };
  if (!r.ok) return { ...base, refused: r.reason };
  const { acks, reads } = respond(r.plan.frames, r.plan.readBack?.reads.map((x) => x.frame) ?? [], [
    TYPE2_CHIPS[chip].cfg?.pwd,
    TYPE2_CHIPS[chip].cfg?.pack,
  ]);
  return {
    ...base,
    frames: r.plan.frames,
    responses: acks,
    lockFlag: r.plan.lockFlag,
    readBack: r.plan.readBack && {
      reads: r.plan.readBack.reads.map((x) => x.frame),
      expect: r.plan.readBack.expect,
      responses: reads,
    },
  };
}

const cases = [];
for (const chip of Object.keys(TYPE2_CHIPS)) {
  const user = type2UserBytes(chip);
  const cap = Math.min(user, Math.floor(user / 8) * 8);
  cases.push(writeCase(`${chip} link only`, chip, tagLinkUri(BASE, REF), 'link'));

  const exact = refForSize(cap);
  if (!exact) throw new Error(`${chip}: no ref length fills ${cap} bytes`);
  const exactCase = writeCase(`${chip} exact capacity`, chip, tagLinkUri(BASE, exact), 'exact');
  cases.push(exactCase);
  const over = refForSize(cap + 1);
  if (!over) throw new Error(`${chip}: no ref length fills ${cap + 1} bytes`);
  cases.push(writeCase(`${chip} one byte over`, chip, tagLinkUri(BASE, over), 'over'));

  cases.push({ ...lockCase(`${chip} lock none`, chip, 'none', {}), tag: 'lock-none' });
  const hasCfg = 'cfg' in TYPE2_CHIPS[chip];
  cases.push({
    ...lockCase(
      `${chip} lock password`,
      chip,
      'password',
      hasCfg ? { password: PASSWORD, cfg: CFG } : { password: PASSWORD },
    ),
    tag: 'lock-password',
  });
  cases.push({
    ...lockCase(`${chip} lock permanent`, chip, 'permanent', {
      permanentAllowed: true,
      ...(hasCfg ? { cfg: CFG } : {}),
    }),
    tag: 'lock-permanent',
  });
  cases.push({
    ...lockCase(`${chip} lock permanent not granted`, chip, 'permanent', {}),
    tag: 'lock-permanent-refused',
  });

  const pages = exactCase.readBack.expect;
  const pageNos = Object.keys(pages).map(Number);
  const mid = pageNos[Math.floor(pageNos.length / 2)];
  const reads = exactCase.readBack.reads;
  const flipped = exactCase.readBack.responses.map((resp, i) => {
    const start = bytes(reads[i])[1];
    if (mid < start || mid > start + 3) return resp;
    const at = (mid - start) * 8;
    return (
      resp.slice(0, at) +
      (Number.parseInt(resp[at], 16) ^ 1).toString(16).toUpperCase() +
      resp.slice(at + 1)
    );
  });
  cases.push({
    ...exactCase,
    name: `${chip} read-back mismatch`,
    tag: 'mismatch',
    readBack: { ...exactCase.readBack, responses: flipped, mismatch: mid },
  });
}

const doc = {
  version: 1,
  note: 'Basic Type 2 tag writes. frames: hex Type 2 commands in send order; responses: the tag answer to each (0A = ACK). readBack.reads answer 16 bytes; mismatch is the first page that differs, or null. Every frame passes isType2FrameAllowed for the chip (lock flag when lockFlag is true). uri is the NDEF URI record written; cc is page 3 as read; input is the lock plan input.',
  cases,
};

const raw = JSON.stringify(doc, null, 2);
const text = execFileSync('node_modules/.bin/biome', ['format', '--stdin-file-path', file], {
  input: raw,
}).toString();

if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) {
    console.error(
      `gen-tag-write-vectors: ${file} is stale; run node tools/gen-tag-write-vectors.mjs`,
    );
    process.exit(1);
  }
  console.log(`gen-tag-write-vectors: ok (${cases.length} vectors)`);
} else {
  writeFileSync(file, text);
  console.log(`gen-tag-write-vectors: wrote ${cases.length} vectors`);
}
