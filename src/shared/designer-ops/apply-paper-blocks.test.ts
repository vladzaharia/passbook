import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOp, applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { OpSchema } from '@/shared/designer-ops/index.ts';
import { expectSound } from '@/shared/designer-ops/paper-ops-fixtures.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const doc = (): DesignDoc => ({
  passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
  manifest: structuredClone(EVENT_MANIFEST) as unknown as DesignDoc['manifest'],
  assets: [],
});
const withPaper = (extra: Record<string, unknown> = {}): DesignDoc => {
  const d = doc();
  d.manifest.paper = { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', ...extra };
  return d;
};
type Lists = Record<string, { blocks: { id: string; keep?: true }[]; removed?: string[] }>;
const lists = (d: DesignDoc): Lists =>
  ((d.manifest.paper as { blocks?: { regions: Lists } }).blocks?.regions ?? {}) as Lists;
const ids = (d: DesignDoc, region: string) => lists(d)[region]?.blocks.map((b) => b.id);
const note = (text = 'Doors at 7.'): Op => ({
  op: 'paper-block-add',
  region: 'info',
  block: { kind: 'note', text },
});
const run = (d: DesignDoc, ...ops: Op[]) =>
  ops.reduce((acc, o) => {
    const next = applyOp(acc, o);
    expectSound(next, {});
    return next;
  }, d);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof BlockOpError ? e.code : String(e);
  }
  return null;
};

describe('paper-block-add', () => {
  it('assigns ids, stores the region and honours the index', () => {
    const d = run(doc(), note('a'), note('b'), {
      op: 'paper-block-add',
      region: 'info',
      block: { kind: 'divider' },
      index: 0,
    });
    expect(ids(d, 'info')).toEqual(['divider-1', 'note-1', 'note-2']);
  });

  it('takes a given id and refuses a taken one', () => {
    const d = run(doc(), {
      op: 'paper-block-add',
      region: 'details',
      block: { kind: 'heading', id: 'mine', text: 'Hi' },
    });
    expect(ids(d, 'details')).toEqual(['mine']);
    expect(
      code(() =>
        applyOp(d, {
          op: 'paper-block-add',
          region: 'info',
          block: { kind: 'heading', id: 'mine', text: 'Hi' },
        }),
      ),
    ).toBe('BLOCK_ID_TAKEN');
  });

  it('refuses a ninth block in a region and a 25th in a print', () => {
    let d = doc();
    for (let i = 0; i < 8; i++) d = run(d, note(`n${i}`));
    expect(code(() => applyOp(d, note()))).toBe('BLOCK_REGION_FULL');
    expect(ids(d, 'info')).toHaveLength(8);
    const full = withPaper({
      blocks: {
        regions: Object.fromEntries(
          ['lead', 'stub', 'cutout'].map((r, i) => [
            r,
            {
              blocks: Array.from({ length: 8 }, (_, j) => ({ id: `x${i}-${j}`, kind: 'divider' })),
            },
          ]),
        ),
      },
    });
    expect(code(() => applyOp(full, note()))).toBe('BLOCK_PRINT_FULL');
  });

  it('refuses text the print allow-list rejects', () => {
    expect(code(() => applyOp(doc(), note('{{ now | date }}')))).toBe('BLOCK_INVALID');
    expect(code(() => applyOp(doc(), note('{{ scan.secret }}')))).toBe('BLOCK_INVALID');
  });

  it('rejects an unknown region or kind in the schema', () => {
    const bad = (o: unknown) => OpSchema.safeParse(o).success;
    expect(bad({ op: 'paper-block-add', region: 'lead', block: { kind: 'note', text: 'x' } })).toBe(
      false,
    );
    expect(bad({ op: 'paper-block-add', region: 'nope', block: { kind: 'note', text: 'x' } })).toBe(
      false,
    );
    expect(bad({ op: 'paper-block-add', region: 'info', block: { kind: 'columns' } })).toBe(false);
  });

  it('upgrades a legacy back first, and drops it', () => {
    const d0 = withPaper({ back: [{ title: 'Terms', text: 'No refunds.' }] });
    const d = run(d0, {
      op: 'paper-block-add',
      region: 'details',
      block: { kind: 'note', text: 'More' },
    });
    expect(ids(d, 'details')).toEqual(['back-1', 'note-1']);
    expect(d.manifest.paper).not.toHaveProperty('back');
  });
});

describe('paper-block-remove', () => {
  it('removes a block and writes a tombstone for a tagged one', () => {
    const d0 = run(doc(), note('a'), note('b'));
    lists(d0).info?.blocks.splice(0, 1, {
      id: 'venue',
      from: 'venue',
      kind: 'note',
      text: 'v',
    } as never);
    const d = run(
      d0,
      { op: 'paper-block-remove', id: 'venue' },
      { op: 'paper-block-remove', id: 'note-2' },
    );
    expect(ids(d, 'info')).toEqual([]);
    expect(lists(d).info?.removed).toEqual(['venue']);
  });

  it('fails on an unknown id', () => {
    expect(code(() => applyOp(doc(), { op: 'paper-block-remove', id: 'nope' }))).toBe(
      'BLOCK_NOT_FOUND',
    );
  });
});

describe('paper-block-nudge', () => {
  it('moves within the region and stops at both ends', () => {
    const base = run(doc(), note('a'), note('b'), note('c'));
    const n = (id: string, delta: -1 | 1): Op => ({ op: 'paper-block-nudge', id, delta });
    expect(ids(run(base, n('note-3', -1)), 'info')).toEqual(['note-1', 'note-3', 'note-2']);
    expect(ids(run(base, n('note-1', 1)), 'info')).toEqual(['note-2', 'note-1', 'note-3']);
    expect(ids(run(base, n('note-1', -1)), 'info')).toEqual(['note-1', 'note-2', 'note-3']);
    expect(ids(run(base, n('note-3', 1)), 'info')).toEqual(['note-1', 'note-2', 'note-3']);
  });
});

describe('paper-block-set', () => {
  const set = (id: string, patch: Record<string, unknown>): Op =>
    ({ op: 'paper-block-set', id, patch }) as Op;

  it('edits fields, removes on null and sets keep', () => {
    const d = run(
      doc(),
      note('a'),
      set('note-1', { text: 'b', title: 'T', keep: true }),
      set('note-1', { title: null }),
    );
    expect(lists(d).info?.blocks[0]).toEqual({ id: 'note-1', kind: 'note', text: 'b', keep: true });
  });

  it('refuses a fourth keep block and a field the kind lacks', () => {
    let d = doc();
    for (let i = 0; i < 4; i++) d = run(d, note(`n${i}`));
    for (let i = 1; i <= 3; i++) d = run(d, set(`note-${i}`, { keep: true }));
    expect(code(() => applyOp(d, set('note-4', { keep: true })))).toBe('BLOCK_KEEP_LIMIT');
    expect(code(() => applyOp(d, set('note-4', { weight: 2 })))).toBe('BLOCK_INVALID');
    expect(code(() => applyOp(d, set('note-4', { text: '{{ now | date }}' })))).toBe(
      'BLOCK_INVALID',
    );
    expect(lists(d).info?.blocks[3]).toEqual({ id: 'note-4', kind: 'note', text: 'n3' });
  });
});

describe('unrelated state', () => {
  it('leaves other paper fields alone and survives a later paper op', () => {
    const d0 = withPaper();
    const before = structuredClone(d0.manifest.paper) as Record<string, unknown>;
    const d = run(d0, note());
    const { blocks: _b, ...rest } = d.manifest.paper as Record<string, unknown>;
    expect(rest).toEqual(before);
    const after = applyOp(d, { op: 'paper', patch: { ink: 'mono' } });
    expect(ids(after, 'info')).toEqual(['note-1']);
  });

  it('never changes the input doc, so an untouched design keeps its paper block', () => {
    const d0 = withPaper();
    const snapshot = structuredClone(d0);
    expect(code(() => applyOp(d0, { op: 'paper-block-remove', id: 'x' }))).toBe('BLOCK_NOT_FOUND');
    applyOp(d0, note());
    expect(d0).toEqual(snapshot);
  });
});

describe('baseline blocks', () => {
  const baselines = {
    info: [
      { id: 'venue', kind: 'heading', text: '{{event.venue}}' },
      { id: 'terms', kind: 'note', text: 'No refunds.', keep: true },
    ],
  } as const;
  const ctx = { baselines } as never;
  const remove = (id: string): Op => ({ op: 'paper-block-remove', id });
  const apply = (d: DesignDoc, o: Op) => applyOpWith(d, o, ctx);

  it('stores the baseline tagged on the first edit and leaves a tombstone on removal', () => {
    const d = apply(withPaper(), remove('venue'));
    expect(ids(d, 'info')).toEqual(['terms']);
    expect(lists(d).info?.removed).toEqual(['venue']);
    expect(lists(d).info?.blocks[0]).toMatchObject({ id: 'terms', from: 'terms', keep: true });
  });

  it('adds after the baseline on a region that was never stored', () => {
    const d = apply(withPaper(), note());
    expect(ids(d, 'info')).toEqual(['venue', 'terms', 'note-1']);
  });

  it('restores a removed baseline block and clears its tombstone', () => {
    const gone = apply(withPaper(), remove('venue'));
    const back = apply(gone, {
      op: 'paper-block-add',
      region: 'info',
      index: 0,
      block: { ...baselines.info[0], from: 'venue' } as never,
    });
    expect(ids(back, 'info')).toEqual(['venue', 'terms']);
    expect(lists(back).info?.removed).toBeUndefined();
  });

  it('refuses to restore a block that was not removed', () => {
    expect(
      code(() =>
        apply(withPaper(), {
          op: 'paper-block-add',
          region: 'info',
          block: { id: 'other', kind: 'heading', text: 'x', from: 'venue' } as never,
        }),
      ),
    ).toBe('BLOCK_INVALID');
  });

  it('puts a legacy back ahead of the baseline on the first edit', () => {
    const d0 = withPaper({ back: [{ title: 'Parking', text: 'Lot B.' }] });
    const d = applyOpWith(
      d0,
      { op: 'paper-block-add', region: 'details', block: { kind: 'divider' } },
      {
        baselines: { details: [{ id: 'contact', kind: 'note', text: 'Ask.' }] },
      },
    );
    expect(ids(d, 'details')).toEqual(['back-1', 'contact', 'divider-1']);
    expect((d.manifest.paper as { back?: unknown }).back).toBeUndefined();
  });
});

describe('stock, ids and regions the design does not draw', () => {
  const info = (d: DesignDoc, ctx = {}) => applyOpWith(d, note(), ctx as never);

  it('upgrades a legacy back into info on paper stock and details on card stock', () => {
    const back = [{ title: 'Terms', text: 'No refunds.' }];
    const paper = applyOp(withPaper({ size: 'letter', back }), note());
    expect(ids(paper, 'info')).toEqual(['back-1', 'note-1']);
    expect(lists(paper).details).toBeUndefined();
    expect(paper.manifest.paper).not.toHaveProperty('back');
    const card = applyOp(withPaper({ back }), {
      op: 'paper-block-add',
      region: 'details',
      block: { kind: 'divider' },
    });
    expect(ids(card, 'details')).toEqual(['back-1', 'divider-1']);
    expect(lists(card).info).toBeUndefined();
  });

  it('keeps ids unique across regions when a baseline reuses one', () => {
    const baselines = {
      details: [{ id: 'note', kind: 'note', text: 'Entry.' }],
      info: [{ id: 'note', kind: 'note', text: 'Doors.' }],
    };
    const stored = withPaper({
      size: 'letter',
      blocks: { regions: { details: { blocks: [{ id: 'note', kind: 'note', text: 'Old.' }] } } },
    });
    const d = info(stored, { baselines });
    const all = [...(ids(d, 'details') ?? []), ...(ids(d, 'info') ?? [])];
    expect(new Set(all).size).toBe(all.length);
    expect(lists(d).info?.blocks[0]).toMatchObject({ id: 'note-1', from: 'note' });
    expect(
      code(() =>
        applyOpWith(d, { ...note(), block: { id: 'note', kind: 'note', text: 'x' } } as Op),
      ),
    ).toBe('BLOCK_ID_TAKEN');
  });

  it('does not count lists of regions the design does not draw, and keeps them', () => {
    const hidden = ['lead', 'stub', 'cutout'].map((r, i) => [
      r,
      { blocks: Array.from({ length: 8 }, (_, j) => ({ id: `x${i}-${j}`, kind: 'divider' })) },
    ]);
    const full = withPaper({ size: 'letter', blocks: { regions: Object.fromEntries(hidden) } });
    const d = info(full, { baselines: { info: [] } });
    expect(ids(d, 'info')).toEqual(['note-1']);
    expect(ids(d, 'lead')).toHaveLength(8);
    expect(code(() => applyOp(full, note()))).toBe('BLOCK_PRINT_FULL');
  });
});
