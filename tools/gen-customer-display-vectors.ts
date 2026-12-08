// Writes test/vectors/customer-display-level2.json from the contract's own functions, for the iOS and Android shells.
// Regenerate: node tools/gen-customer-display-vectors.ts; --check compares only.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SCAN_ICONS } from '../src/passkit/template/scan-display/icons.ts';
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

type Case = { name: string; level: number | null; input: string; expected: unknown; page?: string };

const messages: Case[] = [];
const add = (name: string, level: number | null, message: unknown, page?: string) => {
  const input = typeof message === 'string' ? message : JSON.stringify(message);
  messages.push({
    name,
    level,
    input,
    expected: downgradeDisplayMessage(input, level ?? undefined),
    ...(page ? { page } : {}),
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
add('timeZone passes through at level 2', 2, { ...status, timeZone: 'Asia/Tokyo' });
add('timeZone stays at level 1', 1, { ...status, timeZone: 'Asia/Tokyo', view: views.ok });
// Only values the native regex and our Intl check agree on: "../x" and 65 characters are both invalid.
add(
  'unreadable timeZone reads as absent, the message passes',
  2,
  {
    ...status,
    timeZone: '../x',
  },
  'The page reads the unreadable timeZone as absent.',
);
add(
  'overlong timeZone reads as absent, the message passes',
  2,
  {
    ...status,
    timeZone: 'A'.repeat(65),
  },
  'The page reads the overlong timeZone as absent.',
);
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
add(
  'liveCode on hold passes through at level 2',
  2,
  { ...status, view: holdLive },
  'The page does not show the liveCode cue on hold.',
);
add('liveCode on hold is an invalid view at level 1', 1, { ...status, view: holdLive });
add('unknown view key drops the view at level 1', 1, {
  ...status,
  view: { ...(views.ok as object), future: 'x' },
});
add('unknown screen drops the view at level 1', 1, {
  ...status,
  view: { ...base, screen: 'later' },
});
add(
  'unknown screen passes through at level 2',
  2,
  { ...status, view: { ...base, screen: 'later' } },
  'The page maps an unknown screen to see_desk.',
);
add('wrong glyph family drops the view at level 1', 1, {
  ...status,
  view: { ...base, screen: 'ok', glyph: 'desk' },
});

const chip = { id: 'c1', text: 'VIP', tone: 'gold', icon: 'user' };
const row = (r: object) => ({ id: 'r1', ...r });
const panelOf = (rows: object[]) => ({
  id: 'p1',
  kind: 'membership',
  title: 'Plan',
  icon: 'user',
  tone: null,
  rows,
});
const withView = (patch: object) => ({ ...status, view: { ...base, screen: 'ok', ...patch } });
const vb = (name: string, patch: object) => {
  add(`${name}, level 1 drops the view`, 1, withView(patch));
  add(`${name}, level 2 passes through`, 2, withView(patch));
};
add(
  'valid chips, panel rows and lines pass at level 1',
  1,
  withView({
    chips: [chip, { ...chip, id: 'c2', icon: null }],
    lines: [{ icon: 'user', text: 'Hello' }],
    panel: panelOf([
      row({ type: 'heading', text: 'Hi', detail: null }),
      row({ type: 'field', label: 'L', value: 'V', icon: 'user', strong: true }),
      row({ type: 'big', label: null, value: '12', unit: null, tone: 'teal' }),
      row({
        type: 'columns',
        size: 'big',
        oneLine: true,
        items: [
          { label: 'A', value: '1' },
          { label: 'B', value: '2' },
        ],
      }),
      row({
        type: 'progress',
        value: 2,
        goal: 5,
        before: null,
        style: 'bar',
        icon: null,
        rewards: 0,
        caption: 'c',
      }),
      row({
        type: 'list',
        pair: false,
        oneLine: true,
        items: [{ id: 'i', icon: 'user', text: 't', detail: null }],
      }),
    ]),
  }),
);
add(
  'more valid rows pass at level 1',
  1,
  withView({
    panel: panelOf([
      row({
        type: 'money',
        label: null,
        amount: 5,
        currency: 'USD',
        text: '$5',
        before: null,
        change: null,
        low: false,
        pending: [],
      }),
      row({
        type: 'history',
        items: [
          {
            at: 1,
            when: null,
            amount: null,
            delta: null,
            where: null,
            label: null,
            elsewhere: false,
          },
        ],
        empty: null,
      }),
      row({ type: 'image', source: 'strip', url: null, alt: '', title: null, detail: null }),
      row({ type: 'chips', items: [chip] }),
      row({ type: 'note', text: 'n', tone: 'info', icon: null }),
      row({ type: 'divider' }),
    ]),
  }),
);
vb('unknown icon in a chip', { chips: [{ ...chip, icon: 'nope' }] });
vb('unknown icon in a line', { lines: [{ icon: 'nope', text: 'x' }] });
vb('null icon in a line', { lines: [{ icon: null, text: 'x' }] });
vb('unknown icon in the panel', {
  panel: { ...panelOf([row({ type: 'divider' })]), icon: 'nope' },
});
vb('unknown icon in a field row', {
  panel: panelOf([row({ type: 'field', label: 'L', value: 'V', icon: 'nope', strong: false })]),
});
vb('null icon in a list row', {
  panel: panelOf([
    row({
      type: 'list',
      pair: false,
      oneLine: false,
      items: [{ id: 'i', icon: null, text: 't', detail: null }],
    }),
  ]),
});
vb('chip without a tone', { chips: [{ id: 'c1', text: 'VIP', icon: null }] });
vb('chip with empty text', { chips: [{ ...chip, text: '' }] });
vb('three chips', { chips: [chip, chip, chip] });
vb('panel without rows', { panel: panelOf([]) });
vb('panel with an unknown kind', { panel: { ...panelOf([row({ type: 'divider' })]), kind: 'x' } });
vb('panel row of an unknown type', { panel: panelOf([row({ type: 'carousel' })]) });
vb('panel row missing a field', { panel: panelOf([row({ type: 'heading', text: 'Hi' })]) });
vb('big columns value over 8 characters', {
  panel: panelOf([
    row({
      type: 'columns',
      size: 'big',
      oneLine: false,
      items: [
        { label: 'A', value: '123456789' },
        { label: 'B', value: '2' },
      ],
    }),
  ]),
});
vb('progress goal of zero', {
  panel: panelOf([
    row({
      type: 'progress',
      value: 0,
      goal: 0,
      before: null,
      style: 'bar',
      icon: null,
      rewards: 0,
      caption: '',
    }),
  ]),
});

// Edge rules the shells mirror from JavaScript and zod.
add('revision at 2^53-1 is kept', 1, { ...status, revision: Number.MAX_SAFE_INTEGER });
add('revision at 2^53 fails the message', 1, { ...status, revision: Number.MAX_SAFE_INTEGER + 1 });
const named = (name: string) => ({ ...status, branding: { name, accent: null, logoSha: null } });
add('branding name of only U+FEFF is trimmed away and fails the message', 1, named('\uFEFF'));
add('branding name U+FEFF around a letter is trimmed and kept', 1, named('\uFEFFA\uFEFF'));
add('branding name of only U+0085 is not trimmed and passes', 1, named('\u0085'));
const decomposed = 'e\u0301';
const withLane = (lane: string) => withView({ lane });
add(
  'lane of 10 decomposed letters is 10 after NFC and keeps the view',
  1,
  withLane(decomposed.repeat(10)),
);
add(
  'lane of 11 decomposed letters is over 10 and removes the view',
  1,
  withLane(decomposed.repeat(11)),
);
add('lane of only U+FEFF is trimmed away and removes the view', 1, withLane('\uFEFF'));
add('lane of U+0085 is a control and removes the view', 1, withLane('\u0085'));

add(
  'duplicate keys: the last value wins, as JSON.parse does',
  1,
  '{"status":"nope","revision":-5,"status":"accepted","revision":1,"revision":4,"sound":false,"sound":true}',
);
add(
  'duplicate keys: a later invalid value fails the message',
  1,
  '{"status":"accepted","revision":4,"revision":-1}',
);
// A lone surrogate survives JSON.parse and JSON.stringify as an escape, but a Swift string cannot hold one: the shells
// read it as U+FFFD, and the rest of the message must still pass. `expected` is the contract's answer made well formed.
const wellFormed = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value).replace(/\\\\|\\u(d[89a-f][0-9a-f]{2})/g, (m, hex) =>
      hex ? '\uFFFD' : m,
    ),
  );
const addLone = (name: string, level: number, message: unknown) => {
  add(name, level, message);
  const last = messages.at(-1);
  if (!last) throw new Error(`no vector to amend for ${name}`);
  last.expected = wellFormed(last.expected);
};
addLone('branding name of a lone high surrogate reads as U+FFFD and passes', 1, named('\uD800'));
addLone('lane of a lone low surrogate reads as U+FFFD and keeps the view', 1, withLane('\uDC00'));
addLone('lone surrogate in a key and a value near the cap reads as U+FFFD', 1, {
  ...status,
  '\uD83Dk': '\uD83D',
  pad: 'p'.repeat(DISPLAY_MESSAGE_MAX_BYTES - 200),
});

// JSON nesting depth: StrictJson's rule. The root object is depth 0 and any value deeper than 64 drops the message.
// Here `x` holds N nested empty arrays (innermost at depth N: 64 passes, 65 drops), or N-1 around one number (the number is at depth N).
const nested = (arrays: number, leaf: string) =>
  `{"status":"accepted","revision":4,"sound":true,"x":${'['.repeat(arrays)}${leaf}${']'.repeat(arrays)}}`;
const droppedByDepth = (name: string, level: number, input: string) =>
  messages.push({ name, level, input, expected: null });
add('nesting 64 deep is kept', 1, nested(64, ''));
droppedByDepth('nesting 65 deep drops the message', 1, nested(65, ''));
add('nesting 63 deep around a number is kept', 1, nested(63, '1'));
droppedByDepth('nesting 64 deep around a number drops the message', 1, nested(64, '1'));
add('nesting 64 deep passes through at level 2', 2, nested(64, ''));
droppedByDepth('nesting 65 deep drops the message at level 2', 2, nested(65, ''));

const display = { preset: 'greeting', dwell: { okMs: 3000 }, future: 1 };
add('valid display passes at level 1', 1, { ...status, display });
add('display with unreadable fields passes at level 1', 1, {
  ...status,
  display: { preset: 'nope', modules: 5 },
});
add('null display drops the message', 1, { ...status, display: null });
add('string display drops the message', 2, { ...status, display: 'x' });
add('array display drops the message', 2, { ...status, display: [] });

const HELLO_MAX_BYTES = 1024;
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
  '{"level":2.0}',
  '{"level":2e0}',
  { features: ['customerView'], level: 2, pad: 'x'.repeat(HELLO_MAX_BYTES) },
];
const hellos = helloInputs.map((input) => {
  const raw = typeof input === 'string' ? input : JSON.stringify(input);
  // The cap is the shell's own rule: an over-size hello is not read at all.
  const level =
    Buffer.byteLength(raw) > HELLO_MAX_BYTES
      ? null
      : (DisplayPageHelloSchema.parse(JSON.parse(raw)).level ?? null);
  return { input: raw, level };
});

const doc = {
  version: 1,
  note: 'Customer display bridge, level 2. maxBytes is DISPLAY_MESSAGE_MAX_BYTES. hellos: a page hello (raw JSON; over maxHelloBytes it is not read) and the level the shell takes from it (null: absent, 1). messages: a raw message from the app, the level of the page it goes to (null: absent) and what the page gets (null: dropped). Compare as parsed JSON. Below level 2 the view is downgraded as downgradeCustomerView does and `level` is dropped; at 2 and above the message is unchanged. Unknown message keys stay; a view that is not valid (ScanCustomerViewSchema) is removed below level 2; an invalid status, revision, branding or sound, or a `display` that is not an object, bad JSON or more than maxBytes UTF-8 bytes drops the message. Chips, the panel with its rows and lines are checked to the strict schema, so an icon that is not in `icons` removes the view below level 2. A case may carry `page`: what the page does with a message the shell passes unchanged (not checked by the shells). Expected values come from downgradeDisplayMessage. Nesting deeper than 64 (the root is depth 0, any value deeper than 64) drops the message in both shells. A lone surrogate reads as U+FFFD (a Swift string cannot hold one); Android compares after the same replacement.',
  maxBytes: DISPLAY_MESSAGE_MAX_BYTES,
  maxHelloBytes: HELLO_MAX_BYTES,
  icons: [...SCAN_ICONS],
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
