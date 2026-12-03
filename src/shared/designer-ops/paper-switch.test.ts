import { describe, expect, it } from 'vitest';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { lists, withPaper } from '@/shared/designer-ops/paper-ops-fixtures.ts';
import { pruneCustom, switchSummary } from '@/shared/designer-ops/paper-switch.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const note = (id: string, text: string) => ({ id, kind: 'note' as const, text });
const A = { details: [note('hello', 'Hello A'), note('bye', 'Bye A')] };
const B = { details: [note('hello', 'Hello B'), note('extra', 'Extra B')] };
const faces = { details: 'back' };
const rules = { details: { allow: ['note'], cap: 8 } } as never;

const setup = (...ops: Op[]) =>
  ops.reduce(
    (d, o) => applyOpWith(d, o, { baselines: A as never, faces, rules }),
    withPaper({ size: 'cr80', design: 'a' }),
  );
const toB = (doc: ReturnType<typeof setup>) =>
  applyOpWith(
    doc,
    { op: 'paper', patch: { design: 'b' } },
    { baselines: A as never, faces, rules, switchTo: B as never },
  );
const edit = (id: string, text: string): Op => ({
  op: 'paper-block-set',
  id,
  patch: { text } as never,
});
const texts = (doc: ReturnType<typeof setup>) =>
  lists(doc).details?.blocks.map((b) => `${b.from ?? '-'}:${(b as { text?: string }).text}`);

describe('a paper op that changes the design', () => {
  it('rebuilds untouched baseline copies from the new design', () => {
    const doc = setup(edit('hello', 'Hello A'), { op: 'paper-block-remove', id: 'bye' });
    expect(texts(toB(doc))).toEqual(['hello:Hello B', 'extra:Extra B']);
  });

  it('keeps an edited block and adds the new baseline beside it', () => {
    const doc = setup(edit('hello', 'Mine'));
    expect(texts(toB(doc))).toContain('hello:Mine');
    expect(texts(toB(doc))).toContain('extra:Extra B');
  });

  it('keeps an added block', () => {
    const doc = setup({ op: 'paper-block-add', region: 'details', block: note('own', 'Own') });
    expect(texts(toB(doc))).toContain('-:Own');
  });

  it('keeps a removed baseline block removed', () => {
    const doc = setup({ op: 'paper-block-remove', id: 'hello' });
    const out = lists(toB(doc)).details;
    expect(out?.removed).toEqual(['hello']);
    expect(out?.blocks.some((b) => b.from === 'hello')).toBe(false);
  });

  it('keeps a region the new design does not draw, whole', () => {
    const doc = setup(edit('hello', 'Mine'));
    const out = applyOpWith(
      doc,
      { op: 'paper', patch: { design: 'bare' } },
      { baselines: A as never, switchTo: {} },
    );
    expect(lists(out).details).toEqual(lists(doc).details);
  });

  it('leaves blocks alone without the new design baselines or when the design is the same', () => {
    const doc = setup(edit('hello', 'Mine'));
    const same = applyOpWith(
      doc,
      { op: 'paper', patch: { ink: 'colour' } },
      { baselines: A as never, switchTo: B as never },
    );
    expect(lists(same)).toEqual(lists(doc));
    const bare = applyOpWith(doc, { op: 'paper', patch: { design: 'b' } });
    expect(lists(bare)).toEqual(lists(doc));
  });
});

describe('switch summary', () => {
  const sum = (doc: ReturnType<typeof setup>, to: object | undefined) =>
    switchSummary(doc.manifest.paper, A as never, to as never);

  it('counts what is kept, rebuilt, removed and has no place', () => {
    const doc = setup(
      edit('hello', 'Mine'),
      { op: 'paper-block-add', region: 'details', block: note('own', 'Own') },
      { op: 'paper-block-remove', id: 'bye' },
    );
    expect(sum(doc, B)).toEqual({ kept: 2, rebuilt: 1, removed: 1, noPlace: 0 });
    expect(sum(doc, {})).toEqual({ kept: 0, rebuilt: 0, removed: 1, noPlace: 2 });
  });

  it('is empty when nothing is stored', () => {
    expect(switchSummary(withPaper().manifest.paper, A as never, B as never)).toEqual({
      kept: 0,
      rebuilt: 0,
      removed: 0,
      noPlace: 0,
    });
  });

  it('agrees with the blocks the switch leaves', () => {
    const doc = setup(edit('hello', 'Mine'), { op: 'paper-block-remove', id: 'bye' });
    const s = sum(doc, B);
    const out = lists(toB(doc)).details?.blocks ?? [];
    expect(s.kept + s.rebuilt).toBe(out.length);
  });
});

describe('pruneCustom', () => {
  const slots = [
    { id: 'title', type: 'text' },
    { id: 'door', type: 'code' },
    { id: 'foot', type: 'meta' },
    { id: 'second', type: 'barcode' },
  ];
  const run = (edits: Record<string, object>) => pruneCustom({ slots: edits }, { slots });

  it('keeps an edit the slot accepts', () => {
    expect(run({ title: { hide: true, label: 'T' }, second: { hide: true } })).toMatchObject({
      slotEdits: 0,
    });
  });

  it('drops an edit of a slot the design lacks, locks, or draws as decor', () => {
    const out = run({
      title: { hide: true },
      nope: { hide: true },
      door: { hide: true },
      foot: { label: 'F' },
      second: { expr: 'pass.serialNumber' },
    });
    expect(out.slotEdits).toBe(4);
    expect(out.custom).toEqual({ slots: { title: { hide: true } } });
  });
});
