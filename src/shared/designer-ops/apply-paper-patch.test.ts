import { describe, expect, it } from 'vitest';
import { baselineHash, contentHash } from '@/passkit/print/blocks/baseline.ts';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { code, expectSound, lists, withPaper } from '@/shared/designer-ops/paper-ops-fixtures.ts';
import { PaperBlockSchemas } from '@/shared/designer-ops/schema-paper-blocks.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const faces = { info: 'front' } as const;
interface Row {
  block: Record<string, unknown>;
  patch: Record<string, unknown>;
  changed: Record<string, unknown>;
  bad: Record<string, unknown>;
}
const KINDS: Record<string, Row> = {
  list: {
    block: { kind: 'list', role: 'bring' },
    patch: { role: null, lines: ['a', 'b'], style: 'check' },
    changed: { lines: ['a', 'b'], style: 'check' },
    bad: { max: 99 },
  },
  chips: {
    block: { kind: 'chips', items: ['x'] },
    patch: { items: ['x', 'y'], size: 's' },
    changed: { items: ['x', 'y'], size: 's' },
    bad: { items: [] },
  },
  columns: {
    block: { kind: 'columns', source: 'fields' },
    patch: {
      source: null,
      pairs: [
        { label: 'a', text: 'b' },
        { label: 'c', text: 'd' },
      ],
      columns: 2,
    },
    changed: { columns: 2 },
    bad: { source: null, pairs: [{ label: 'a', text: 'b' }] },
  },
  terms: {
    block: { kind: 'terms' },
    patch: { text: 'Final sale.' },
    changed: { text: 'Final sale.' },
    bad: { text: ' ' },
  },
  logo: {
    block: { kind: 'logo' },
    patch: { height: 'l' },
    changed: { height: 'l' },
    bad: { height: 'xl' },
  },
  image: {
    block: { kind: 'image', slot: 'print-image-1' },
    patch: { slot: 'print-image-2', fit: 'cover' },
    changed: { slot: 'print-image-2', fit: 'cover' },
    bad: { slot: 'print-image-9' },
  },
  code: {
    block: { kind: 'code', link: 'org-site' },
    patch: { size: 's' },
    changed: { size: 's' },
    bad: { link: 'elsewhere' },
  },
  spacer: {
    block: { kind: 'spacer' },
    patch: { height: 'l' },
    changed: { height: 'l' },
    bad: { height: 'xxl' },
  },
  note: {
    block: { kind: 'note', text: 'Hi' },
    patch: { title: 'T', lines: 3 },
    changed: { title: 'T', lines: 3 },
    bad: { lines: 9 },
  },
};
const set = (id: string, patch: Record<string, unknown>) =>
  ({ op: 'paper-block-set', id, patch }) as Op;

describe('paper-block-set patches every kind', () => {
  for (const [kind, row] of Object.entries(KINDS)) {
    describe(kind, () => {
      const own = { id: 'b1', ...row.block };
      const bases = { info: [own as Block] };
      const go = (d: ReturnType<typeof withPaper>, o: Op, b: object = {}) => {
        const next = applyOpWith(d, o, { baselines: b as never, faces });
        expectSound(next, b as never);
        return next;
      };

      it('merges a patch into an org-owned block and refuses an invalid one', () => {
        const added = go(withPaper(), { op: 'paper-block-add', region: 'info', block: own } as Op, {
          info: [],
        });
        const d = go(added, set('b1', row.patch), { info: [] });
        expect(lists(d).info?.blocks[0]).toMatchObject({ id: 'b1', kind, ...row.changed });
        expect(code(() => go(added, set('b1', row.bad), { info: [] }))).toBe('BLOCK_INVALID');
      });

      it('edits a baseline block, keeps it derived, and survives a region reset', () => {
        const d = go(withPaper(), set('b1', row.patch), bases);
        const list = lists(d).info;
        const b = list?.blocks[0] as Block;
        expect(b).toMatchObject({ id: 'b1', from: 'b1', fromHash: contentHash(own as Block) });
        expect(b).toMatchObject(row.changed);
        expect(list?.base).toBe(baselineHash(bases.info));
        const reset = go(d, { op: 'paper-region-reset', region: 'info', to: 'baseline' }, bases);
        expect(lists(reset).info?.blocks[0]).toEqual(b);
        expect(code(() => go(withPaper(), set('b1', row.bad), bases))).toBe('BLOCK_INVALID');
      });
    });
  }

  it('refuses a kind change, an id change and the baseline tags at the schema', () => {
    const parse = (patch: object) =>
      PaperBlockSchemas['paper-block-set'].safeParse({ op: 'paper-block-set', id: 'b1', patch })
        .success;
    expect(parse({ text: 'ok' })).toBe(true);
    for (const k of ['kind', 'id', 'from', 'fromHash', 'base'])
      expect(parse({ [k]: 'x' })).toBe(false);
  });

  it('refuses a field the kind lacks', () => {
    const d = withPaper();
    const bases = { info: [{ id: 'n1', kind: 'note', text: 'Hi' } as Block] };
    expect(
      code(() => applyOpWith(d, set('n1', { slot: 'print-image-1' }), { baselines: bases, faces })),
    ).toBe('BLOCK_INVALID');
  });
});

describe('paper-region-reset targets', () => {
  const bases = { info: [{ id: 'v', kind: 'heading', text: 'Venue' } as Block] };
  const edited = () => {
    let d = applyOpWith(
      withPaper(),
      { op: 'paper-block-add', region: 'info', block: { id: 'mine', kind: 'divider' } } as Op,
      { baselines: bases, faces },
    );
    d = applyOpWith(d, set('v', { text: 'Mine' }), { baselines: bases, faces });
    return d;
  };
  it("'baseline' rebuilds the design's blocks and keeps the org's own and edited ones", () => {
    const d = applyOpWith(
      applyOpWith(edited(), { op: 'paper-block-remove', id: 'mine' } as Op, {
        baselines: bases,
        faces,
      }),
      { op: 'paper-region-reset', region: 'info', to: 'baseline' } as Op,
      { baselines: bases, faces },
    );
    expect(lists(d).info?.blocks.map((b) => [b.id, (b as { text?: string }).text])).toEqual([
      ['v', 'Mine'],
    ]);
    const own = applyOpWith(
      edited(),
      { op: 'paper-region-reset', region: 'info', to: 'baseline' } as Op,
      {
        baselines: bases,
        faces,
      },
    );
    expect(lists(own).info?.blocks.map((b) => b.id)).toEqual(['v', 'mine']);
  });
  it("'design' drops the stored list: own blocks and edits go, the design's draw again", () => {
    const d = applyOpWith(
      edited(),
      { op: 'paper-region-reset', region: 'info', to: 'design' } as Op,
      {
        baselines: bases,
        faces,
      },
    );
    expect(lists(d).info).toBeUndefined();
  });
});
