import { describe, expect, it, vi } from 'vitest';
import { hasFrame } from '../../../passkit/print/frames.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { slotsOf } from '../../../passkit/template/paper-design-issues.ts';
import { MAX_CUSTOM_SLOTS } from '../../../passkit/template/paper-extras.ts';
import { paperManifestIssues } from '../../../passkit/template/paper-static.ts';
import { applyOpWith } from '../../../shared/designer-ops/apply.ts';
import { withPaper } from '../../../shared/designer-ops/paper-ops-fixtures.ts';
import { type DesignOffer, pruneCustom } from '../../../shared/designer-ops/paper-switch.ts';
import type { Op } from '../../../shared/designer-ops/types.ts';
import { getDesign } from '../print-designs/catalogue.ts';
import { pruneForDesign } from './ops-paper-prune.ts';
import { applyAll } from './ops-service.ts';

const note = (id: string, text: string) => ({ id, kind: 'note', text });
const designOf = (id: string, baseline: object[] | undefined, drawn: boolean): PrintDesign =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: ['admission', 'membership', 'coupon', 'badge'] },
    formats: {
      'card-landscape': {
        front: { slots: [] },
        back: {
          slots: drawn
            ? [
                {
                  id: 'r-details',
                  type: 'region',
                  region: 'details',
                  boxes: [{ l: 4, t: 4, w: 40, h: 30 }],
                  base: 8,
                  max: 10,
                },
              ]
            : [],
          ...(baseline ? { baseline: { details: baseline } } : {}),
        },
      },
    },
  });

const textSlot = (id: string) => ({
  id,
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box: { l: 4, t: 4, w: 40, h: 8 },
});
const optioned = (id: string, slots: string[], options: object[]): PrintDesign =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: ['admission', 'membership', 'coupon', 'badge'] },
    options,
    formats: { 'card-landscape': { front: { slots: slots.map(textSlot) } } },
  });

const slotted = (id: string, slots: object[]): PrintDesign =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: ['admission', 'membership', 'coupon', 'badge'] },
    formats: { 'card-landscape': { front: { slots } } },
  });
const box = { l: 4, t: 4, w: 40, h: 8 };

const realDesigns = (
  await vi.importActual<typeof import('../../../generated/print-designs.ts')>(
    '../../../generated/print-designs.ts',
  )
).PRINT_DESIGNS;
const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(
  designOf('par-a', [note('hello', 'Hello A'), note('bye', 'Bye A')], true),
  designOf('par-b', [note('hello', 'Hello B'), note('extra', 'Extra B')], true),
  designOf('par-bare', undefined, false),
  optioned(
    'opt-a',
    ['title', 'sub'],
    [
      { id: 'tone', values: ['dark', 'light'], default: 'dark' },
      { id: 'band', values: ['thin', 'wide'], default: 'thin' },
    ],
  ),
  slotted('as-code', [{ id: 'title', type: 'code', symbology: 'qr', box }]),
  slotted('as-fill', [{ id: 'title', type: 'fill', role: 'bg', box }]),
  slotted('as-foot', [{ id: 'title', type: 'meta', size: 6, box }]),
  slotted('as-text', [textSlot('title')]),
  slotted('as-barcode', [
    { id: 'title', type: 'barcode', symbology: 'qr', bind: { role: 'title' }, box },
  ]),
  slotted('rich-a', [
    textSlot('title'),
    textSlot('sub'),
    { id: 'door', type: 'code', symbology: 'qr', box },
    { id: 'bg', type: 'fill', role: 'bg', box },
    { id: 'foot', type: 'meta', size: 6, box },
    { id: 'second', type: 'barcode', symbology: 'qr', bind: { role: 'title' }, box },
  ]),
  slotted('rich-b', [
    { id: 'title', type: 'code', symbology: 'qr', box },
    { id: 'sub', type: 'fill', role: 'bg', box },
    textSlot('door'),
    { id: 'bg', type: 'barcode', symbology: 'qr', bind: { role: 'title' }, box },
    textSlot('foot'),
    { id: 'second', type: 'meta', size: 6, box },
  ]),
  optioned('opt-b', ['title'], [{ id: 'tone', values: ['dark'], default: 'dark' }]),
);

const detail = (id: string) => getDesign(id, 'cr80', registry);
const edit = (id: string, text: string): Op =>
  ({ op: 'paper-block-set', id, patch: { text } }) as Op;
const offerOf = (id: string): DesignOffer => ({
  slots: detail(id).slots.map((x) => ({ id: x.id, type: x.type })),
  options: detail(id).options,
});
const blocksOf = (doc: { manifest: { paper?: unknown } }) =>
  (doc.manifest.paper as { blocks?: unknown }).blocks;

/** The web applies the op in its reducer with the design details the API gave it; the server on save. */
function both(setup: Op[], to: string) {
  const start = applyAll(withPaper({ size: 'cr80', design: 'par-a' }), setup);
  const op: Op = { op: 'paper', patch: { design: to } };
  const server = applyAll(start, [op]);
  const web = applyOpWith(start, op, {
    baselines: detail('par-a').baseline,
    faces: detail('par-a').regionFaces,
    switchTo: detail(to).baseline,
  });
  return { start, server, web };
}

describe('the design switch rebuilds blocks the same on the web and the server', () => {
  const cases: [string, Op[], string][] = [
    ['an unedited baseline', [{ op: 'paper-block-nudge', id: 'bye', delta: -1 }], 'par-b'],
    ['an edited block', [edit('hello', 'Mine')], 'par-b'],
    [
      'an added block',
      [{ op: 'paper-block-add', region: 'details', block: note('own', 'Own') } as Op],
      'par-b',
    ],
    ['a removed baseline block', [{ op: 'paper-block-remove', id: 'bye' }], 'par-b'],
    ['a block whose region the new design lacks', [edit('hello', 'Mine')], 'par-bare'],
  ];
  it.each(cases)('%s', (_name, setup, to) => {
    const { start, server, web } = both(setup, to);
    expect(blocksOf(web)).toEqual(blocksOf(server));
    expect(blocksOf(server)).toBeDefined();
    if (to === 'par-b') expect(blocksOf(server)).not.toEqual(blocksOf(start));
  });
});

describe('the design switch drops content edits the same on the web and the server', () => {
  const run = (custom: object, to: string) => {
    const start = withPaper({ size: 'cr80', design: 'opt-a', custom });
    const op: Op = { op: 'paper', patch: { design: to } };
    const server = applyAll(start, [op]);
    const web = applyOpWith(start, op, {
      baselines: detail('opt-a').baseline,
      switchTo: detail(to).baseline,
      offer: offerOf(to),
    });
    const facts = pruneCustom(custom, offerOf(to));
    return { server, web, facts };
  };
  const customOf = (doc: { manifest: { paper?: unknown } }) =>
    (doc.manifest.paper as { custom?: unknown }).custom;

  const cases: [string, object, object | undefined, { slotEdits: number; options: number }][] = [
    [
      'a slot edit the new design keeps',
      { slots: { title: { hide: true } } },
      { slots: { title: { hide: true } } },
      { slotEdits: 0, options: 0 },
    ],
    [
      'a slot edit the new design lacks',
      { slots: { sub: { hide: true } } },
      undefined,
      { slotEdits: 1, options: 0 },
    ],
    [
      'an option the new design keeps',
      { options: { tone: 'dark' } },
      { options: { tone: 'dark' } },
      { slotEdits: 0, options: 0 },
    ],
    [
      'an option value the new design lacks',
      { options: { tone: 'light' } },
      undefined,
      { slotEdits: 0, options: 1 },
    ],
    [
      'an option the new design lacks',
      { options: { band: 'thin' } },
      undefined,
      { slotEdits: 0, options: 1 },
    ],
  ];
  it.each(cases)('%s', (_name, custom, kept, counts) => {
    const { server, web, facts } = run(custom, 'opt-b');
    expect(customOf(server)).toEqual(kept);
    expect(customOf(web)).toEqual(customOf(server));
    expect(facts).toMatchObject(counts);
  });
});

describe('a slot edit survives a design switch only where the new slot accepts it', () => {
  const cases: [string, object, string, boolean][] = [
    ['a text slot', { hide: true }, 'as-text', true],
    ['a code slot (type clash, locked)', { hide: true }, 'as-code', false],
    ['a footer slot (locked)', { label: 'X' }, 'as-foot', false],
    ['a fill slot (decor)', { hide: true }, 'as-fill', false],
    ['a second code with a serial expression', { expr: 'pass.serialNumber' }, 'as-barcode', false],
    ['a second code with a hide', { hide: true }, 'as-barcode', true],
  ];
  it.each(cases)('%s', (_name, edit, to, kept) => {
    const start = withPaper({ size: 'cr80', design: 'opt-a', custom: { slots: { title: edit } } });
    const op: Op = { op: 'paper', patch: { design: to } };
    const server = applyAll(start, [op]);
    const web = applyOpWith(start, op, {
      baselines: detail('opt-a').baseline,
      switchTo: detail(to).baseline,
      offer: offerOf(to),
    });
    const stored = (d: typeof start) => (d.manifest.paper as { custom?: unknown }).custom;
    expect(stored(server)).toEqual(kept ? { slots: { title: edit } } : undefined);
    expect(stored(web)).toEqual(stored(server));
    expect(pruneCustom({ slots: { title: edit } }, offerOf(to)).slotEdits).toBe(kept ? 0 : 1);
  });
});

describe('every design pair leaves a customisation the save accepts', () => {
  const designs = [...registry, ...realDesigns];
  const SIZE = 'cr80';
  const slotIds = (d: PrintDesign) => [...slotsOf(d).keys()];
  const usable = designs.filter((d) => hasFrame(d, SIZE));
  const pairs = usable.flatMap((a) => usable.filter((b) => b !== a).map((b) => [a, b] as const));
  const customOf = (a: PrintDesign) => ({
    slots: Object.fromEntries(
      slotIds(a)
        .slice(0, MAX_CUSTOM_SLOTS)
        .map((id) => [id, { hide: true as const, label: 'X' }]),
    ),
  });

  it('has designs to test', () => {
    expect(pairs.length).toBeGreaterThan(4);
  });

  it('keeps no edit the save would refuse, and the web counts what the server drops', () => {
    for (const [a, b] of pairs) {
      const custom = customOf(a);
      const before = withPaper({ size: SIZE, design: a.id, custom });
      const after = withPaper({ size: SIZE, design: b.id, custom });
      const out = pruneForDesign(before, after, designs);
      const issues = paperManifestIssues(out.manifest as never, {
        passJson: out.passJson as never,
        designs,
      }).filter((i) => /^PAPER_(SLOT|BLOCK)/.test(i.code));
      expect(issues, `${a.id} -> ${b.id}`).toEqual([]);
      const kept = Object.keys(
        ((out.manifest.paper as { custom?: { slots?: object } }).custom?.slots ?? {}) as object,
      ).length;
      const offer = {
        slots: getDesign(b.id, SIZE, designs).slots.map((x) => ({ id: x.id, type: x.type })),
        options: getDesign(b.id, SIZE, designs).options,
      };
      const web = pruneCustom(custom, offer);
      expect(web.slotEdits, `${a.id} -> ${b.id}`).toBe(Object.keys(custom.slots).length - kept);
    }
  });
});

describe('a switch to the default design (none named) prunes options against that design', () => {
  const dflt = PrintDesignSchema.parse({
    ...optioned('opt-default', ['title'], [{ id: 'tone', values: ['dark'], default: 'dark' }]),
    defaultFor: [{ kind: 'admission', format: 'card-landscape' }],
  });
  it('drops an option value the default lacks, so the save accepts the result', () => {
    const designs = [dflt];
    const before = withPaper({
      size: 'cr80',
      design: 'opt-default',
      custom: { options: { tone: 'light' } },
    });
    const after = withPaper({ size: 'cr80', custom: { options: { tone: 'light' } } });
    const out = pruneForDesign(before, after, designs);
    expect((out.manifest.paper as { custom?: unknown }).custom).toBeUndefined();
    const issues = paperManifestIssues(out.manifest as never, {
      passJson: out.passJson as never,
      designs,
    }).filter((i) => i.code === 'PAPER_OPTION');
    expect(issues).toEqual([]);
  });
});

describe('a design detail offers every slot it draws at any size', () => {
  const twoSizes = PrintDesignSchema.parse({
    id: 'two-sizes',
    name: 'two-sizes',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': { front: { slots: [textSlot('title')] } },
      page: { front: { slots: [textSlot('title'), textSlot('letter-only')] } },
    },
  });
  it('lists a slot drawn only on a page when the size is a card, or no size at all', () => {
    const ids = (size?: string) =>
      getDesign('two-sizes', size, [twoSizes]).offered.map((s) => s.id);
    expect(ids('cr80')).toContain('letter-only');
    expect(ids()).toContain('letter-only');
    expect(getDesign('two-sizes', 'cr80', [twoSizes]).slots.map((s) => s.id)).not.toContain(
      'letter-only',
    );
  });
});
