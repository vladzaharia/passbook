// Generator for test/vectors/tag-write.json: Basic Type 2 tag writes that Swift, Java and the TypeScript
// writer (src/web/scan/input/tag-write) must all produce. Frames are hex, in send order; each write frame
// answers `0A` (ACK) and each read answers 16 bytes. Memory is simulated by type2-sim.ts (OR-only lock pages,
// lock bits that stop writes), so a plan with the wrong order fails here instead of passing.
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
import { type2Sim } from '../src/web/scan/input/tag-write/type2-sim.ts';
import {
  compareReadBack,
  planType2Format,
  planType2Write,
} from '../src/web/scan/input/tag-write/write-type2.ts';

const file = 'test/vectors/tag-write.json';
const BASE = 'https://passbook.mobile';
const REF = 'AbCdEfGhIjKlMnOpQrStUv';
const PASSWORD = { pwd: 'A1B2C3D4', pack: 'E5F6' };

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

/** Factory state per datasheet: NTAG21x ship formatted (page 3 CC, page 4 empty TLV), Ultralight all zero. */
const FACTORY = {
  ntag213: { 3: 'E1101200', 4: '0103A00C', 5: '340300FE' },
  ntag215: { 3: 'E1103E00', 4: '0300FE00' },
  ntag216: { 3: 'E1106D00', 4: '0300FE00' },
};
const CFG0 = [0, 0, 0, 0xff];
const CFG1 = { ntag: [0, 0, 0, 0], ul: [0, 0x05, 0, 0] };

/** The CC a formatted chip carries: its factory CC (NTAG21x) or the format value (Ultralight). */
function formattedCc(chip) {
  const row = TYPE2_CHIPS[chip];
  return FACTORY[chip] ? bytes(FACTORY[chip][3]) : [0xe1, 0x10, row.format, 0];
}

function seedOf(chip) {
  const row = TYPE2_CHIPS[chip];
  const seed = { ...(FACTORY[chip] ?? {}), 3: hex(formattedCc(chip)) };
  if (row.cfg) {
    seed[row.cfg.cfg0] = hex(CFG0);
    seed[row.cfg.cfg1] = hex(chip.startsWith('mf0ul') ? CFG1.ul : CFG1.ntag);
  }
  return seed;
}

async function readAll(sim, frames) {
  const out = [];
  for (const f of frames) out.push(await sim.send(f));
  return out;
}

async function run(name, sim, frames, answers = {}) {
  const responses = [];
  for (const f of frames) responses.push(await sim.send(f));
  const bad = responses.findIndex((r) => r === null);
  if (bad >= 0) throw new Error(`${name}: frame ${frames[bad]} was NAKed`);
  for (const [i, want] of Object.entries(answers))
    if (responses[i] !== want) throw new Error(`${name}: frame ${i} answered ${responses[i]}`);
  return responses;
}

async function writeCase(name, chip, uri, tag, extra = {}) {
  const cc = formattedCc(chip);
  const r = planType2Write({ chip, cc, records: [uriRecord(uri)] });
  const base = { name, chip, cc: hex(cc), uri, tag };
  if (!r.ok) return { ...base, refused: r.reason, need: r.need, have: r.have };
  const { plan } = r;
  const sim = type2Sim(chip, seedOf(chip));
  const responses = await run(name, sim, plan.frames);
  const reads = await readAll(
    sim,
    plan.readBack.reads.map((x) => x.frame),
  );
  if (compareReadBack(plan.readBack, reads) !== null)
    throw new Error(`${name}: own read-back differs`);
  return {
    ...base,
    frames: plan.frames,
    responses,
    readBack: {
      reads: plan.readBack.reads.map((x) => x.frame),
      expect: plan.readBack.expect,
      responses: reads,
      mismatch: null,
    },
    ...extra,
  };
}

async function lockCase(name, chip, lock, input, tag) {
  const r = planType2Lock({ chip, lock, ...input });
  const base = { name, chip, lock, input: { ...input }, tag };
  if (!r.ok) return { ...base, refused: r.reason };
  const sim = type2Sim(chip, seedOf(chip));
  const responses = await run(name, sim, r.plan.frames, r.plan.answers);
  const rb = r.plan.readBack;
  const reads = rb
    ? await readAll(
        sim,
        rb.reads.map((x) => x.frame),
      )
    : [];
  if (rb && compareReadBack(rb, reads) !== null) throw new Error(`${name}: own read-back differs`);
  return {
    ...base,
    frames: r.plan.frames,
    responses,
    answers: r.plan.answers,
    lockFlag: r.plan.lockFlag,
    readBack: rb && {
      reads: rb.reads.map((x) => x.frame),
      expect: rb.expect,
      ...(rb.mask ? { mask: rb.mask } : {}),
      responses: reads,
    },
  };
}

async function formatCase(chip) {
  const blank = [0, 0, 0, 0];
  const before = planType2Write({ chip, cc: blank, records: [uriRecord(tagLinkUri(BASE, REF))] });
  const f = planType2Format({ chip, cc: blank });
  if (!f.ok) throw new Error(`${chip}: format refused ${f.reason}`);
  const sim = type2Sim(chip, {});
  const [ack] = await run(`${chip} format`, sim, [f.plan.frame]);
  const reads = await readAll(
    sim,
    f.plan.readBack.reads.map((x) => x.frame),
  );
  if (compareReadBack(f.plan.readBack, reads) !== null)
    throw new Error(`${chip}: format read-back differs`);
  const write = await writeCase(`${chip} format then link`, chip, tagLinkUri(BASE, REF), 'format');
  return {
    ...write,
    blank: {
      cc: '00000000',
      refused: before.reason,
      frame: f.plan.frame,
      response: ack,
      readBack: {
        reads: f.plan.readBack.reads.map((x) => x.frame),
        expect: f.plan.readBack.expect,
        responses: reads,
      },
    },
  };
}

const cases = [];
for (const chip of Object.keys(TYPE2_CHIPS)) {
  const row = TYPE2_CHIPS[chip];
  const user = type2UserBytes(chip);
  const cap = Math.min(user, formattedCc(chip)[2] * 8);
  cases.push(await writeCase(`${chip} link only`, chip, tagLinkUri(BASE, REF), 'link'));

  const exact = refForSize(cap);
  if (!exact) throw new Error(`${chip}: no ref length fills ${cap} bytes`);
  const exactCase = await writeCase(
    `${chip} exact capacity`,
    chip,
    tagLinkUri(BASE, exact),
    'exact',
  );
  cases.push(exactCase);
  const over = refForSize(cap + 1);
  if (!over) throw new Error(`${chip}: no ref length fills ${cap + 1} bytes`);
  cases.push(await writeCase(`${chip} one byte over`, chip, tagLinkUri(BASE, over), 'over'));

  cases.push(await lockCase(`${chip} lock none`, chip, 'none', {}, 'lock-none'));
  const seed = seedOf(chip);
  const cfg = row.cfg ? { cfg0: bytes(seed[row.cfg.cfg0]), cfg1: bytes(seed[row.cfg.cfg1]) } : null;
  cases.push(
    await lockCase(
      `${chip} lock password`,
      chip,
      'password',
      cfg ? { password: PASSWORD, cfg } : { password: PASSWORD },
      'lock-password',
    ),
  );
  const cc = bytes(seed[3]);
  cases.push(
    await lockCase(
      `${chip} lock permanent`,
      chip,
      'permanent',
      { permanentAllowed: true, cc, ...(cfg ? { cfg } : { auth0: [0x30, 0, 0, 0] }) },
      'lock-permanent',
    ),
  );
  cases.push(
    await lockCase(
      `${chip} lock permanent not granted`,
      chip,
      'permanent',
      {},
      'lock-permanent-refused',
    ),
  );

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
  if (row.format !== undefined) cases.push(await formatCase(chip));
}

const doc = {
  version: 1,
  note: 'Basic Type 2 tag writes. frames: hex Type 2 commands in send order; responses: the tag answer to each (0A = ACK). readBack.reads answer 16 bytes; mismatch is the first page that differs, or null; readBack.mask (page to 8 hex) limits the compare to the bytes it sets. answers maps a frame index to the answer it must give (PWD_AUTH returns PACK). blank is a factory-blank Ultralight: its format frame runs first, then the frames of the case. Every frame passes isType2FrameAllowed for the chip (lock flag when lockFlag is true). uri is the NDEF URI record written; cc is page 3 as read; input is the lock plan input.',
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
