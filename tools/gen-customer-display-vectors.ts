// Writes test/vectors/customer-display-level2.json from the contract's own functions, for the iOS and Android shells.
// Regenerate: node tools/gen-customer-display-vectors.ts; --check compares only.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DISPLAY_MESSAGE_MAX_BYTES,
  DisplayPageHelloSchema,
  downgradeDisplayMessage,
} from '../src/shared/contracts/customer-display-bridge.ts';

const file = resolve(import.meta.dirname, '../test/vectors/customer-display-level2.json');

const base = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Door',
  band: { headline: 'Welcome', sub: null },
  greet: null,
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
};
const level2 = {
  liveCode: true,
  direction: 'in',
  progress: { n: 2, goal: 5 },
  until: 'Good until 1:07 PM',
  glyph: 'check',
  mark: 'a'.repeat(64),
  route: 'ahead-left',
  lane: 'Lane 3',
};
const views: Record<string, unknown> = {
  ok: { ...base, screen: 'ok', ...level2 },
  'ok partial': { ...base, screen: 'ok', partial: true, glyph: 'check-circle' },
  review: {
    ...base,
    screen: 'review',
    liveCode: true,
    progress: { n: 1, goal: 3 },
    figure: '$12.00',
  },
  ready: { ...base, screen: 'ready', liveCode: true },
  hold: { ...base, screen: 'hold', glyph: 'hand-raised', route: 'back', lane: 'Desk' },
  see_desk: { ...base, screen: 'see_desk', glyph: 'desk', mark: 'b'.repeat(64) },
  'level 1 only': { ...base, screen: 'ok', welcome: 'Hi there' },
};
const status = { status: 'accepted', revision: 4, branding: null, sound: true };
const screenInfo = { rev: '0123456789abcdef', media: [], passes: [], more: 0, ways: [], marks: [] };

type Case = { name: string; level: number | null; input: string; expected: unknown };

const messages: Case[] = [];
const add = (name: string, level: number | null, message: unknown) => {
  const input = typeof message === 'string' ? message : JSON.stringify(message);
  messages.push({
    name,
    level,
    input,
    expected: downgradeDisplayMessage(input, level ?? undefined),
  });
};
for (const [name, view] of Object.entries(views)) {
  const message = { ...status, view, screenInfo, level: 2 };
  add(`${name}, level 2 passes through`, 2, message);
  add(`${name}, level 3 passes through`, 3, message);
  add(`${name}, no level downgrades`, null, message);
  add(`${name}, level 1 downgrades`, 1, message);
}
add('status only, no level', null, status);
add('status only, level 2', 2, status);
add('null view is idle', 1, { ...status, view: null });
add('view that is not an object drops the view', 1, { ...status, view: 5 });
add('unknown top-level fields stay', 1, { ...status, future: { a: 1 }, view: views.ok });
add('unknown top-level fields stay at level 2', 2, { ...status, future: [1], view: views.ok });
add('unknown view fields stay at level 2', 2, {
  ...status,
  view: { ...(views.ok as object), future: 'x' },
});
add('bad status fails the message', 2, { ...status, status: 'nope' });
add('negative revision fails the message', 2, { ...status, revision: -1 });
add('not JSON fails the message', 2, '{"status":');
add('not an object fails the message', 2, '[1]');
const pad = 'x'.repeat(DISPLAY_MESSAGE_MAX_BYTES);
add('over the cap fails the message', 2, { ...status, future: pad });
const fits = JSON.stringify({ ...status, future: '' });
const room = DISPLAY_MESSAGE_MAX_BYTES - fits.length;
const atCap = (extra: number) =>
  JSON.stringify({
    ...status,
    future: `${'é'.repeat(Math.floor((room + extra) / 2))}${'x'.repeat((room + extra) % 2)}`,
  });
add('exactly at the cap passes', 2, atCap(0));
add('exactly at the cap passes, level 1', 1, atCap(0));
add('one byte over the cap fails', 2, atCap(1));
add('cap counts bytes, not characters', 2, atCap(2));
add('invalid branding fails the message', 2, { ...status, branding: { name: '' } });
add('invalid sound fails the message', 1, { ...status, sound: 'yes' });
add('unknown branding key fails the message', 2, {
  ...status,
  branding: { name: 'A', accent: null, logoSha: null, extra: 1 },
});
add('screenInfo with liveCodeMark, level 2', 2, {
  ...status,
  screenInfo: { ...screenInfo, liveCodeMark: true },
  view: views.ready,
});
add('screenInfo with liveCodeMark, level 1', 1, {
  ...status,
  screenInfo: { ...screenInfo, liveCodeMark: true },
  view: views.ready,
});
const holdLive = { ...base, screen: 'hold', glyph: 'hand-raised', liveCode: true };
add('liveCode on hold passes through at level 2', 2, { ...status, view: holdLive });
add('liveCode on hold is an invalid view at level 1', 1, { ...status, view: holdLive });
add('unknown view key drops the view at level 1', 1, {
  ...status,
  view: { ...(views.ok as object), future: 'x' },
});
add('unknown screen drops the view at level 1', 1, {
  ...status,
  view: { ...base, screen: 'later' },
});
add('unknown screen passes through at level 2', 2, {
  ...status,
  view: { ...base, screen: 'later' },
});
add('wrong glyph family drops the view at level 1', 1, {
  ...status,
  view: { ...base, screen: 'ok', glyph: 'desk' },
});

const helloInputs: unknown[] = [
  {},
  { features: ['customerView'] },
  { features: ['customerView'], level: 1 },
  { features: ['customerView'], level: 2 },
  { level: 9 },
  { level: 10 },
  { level: 0 },
  { level: 2.5 },
  { level: '2' },
  { level: null },
  { features: 'customerView', level: 2 },
  { features: ['customerView'], level: 2, future: true },
];
const hellos = helloInputs.map((input) => ({
  input: JSON.stringify(input),
  level: DisplayPageHelloSchema.parse(input).level ?? null,
}));

const doc = {
  version: 1,
  note: 'Customer display bridge, level 2. maxBytes is DISPLAY_MESSAGE_MAX_BYTES. hellos: a page hello (raw JSON) and the level the shell takes from it (null: absent, 1). messages: a raw message from the app, the level of the page it goes to (null: absent) and what the page gets (null: dropped). Compare as parsed JSON. Below level 2 the view is downgraded as downgradeCustomerView does and `level` is dropped; at 2 and above the message is unchanged. Unknown message keys stay; a view that is not valid (ScanCustomerViewSchema) is removed below level 2; an invalid status, revision, branding or sound, bad JSON or more than maxBytes UTF-8 bytes drops the message. Expected values come from downgradeDisplayMessage.',
  maxBytes: DISPLAY_MESSAGE_MAX_BYTES,
  hellos,
  messages,
};
const text = execFileSync('node_modules/.bin/biome', ['format', '--stdin-file-path', file], {
  input: JSON.stringify(doc, null, 2),
}).toString();

if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) {
    console.error(
      `gen-customer-display-vectors: ${file} is stale; run node tools/gen-customer-display-vectors.ts`,
    );
    process.exit(1);
  }
  console.log(`gen-customer-display-vectors: ok (${messages.length} messages)`);
} else {
  writeFileSync(file, text);
  console.log(`gen-customer-display-vectors: wrote ${messages.length} messages`);
}
