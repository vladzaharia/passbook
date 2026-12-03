import { describe, expect, it } from 'vitest';
import { baselineHash, baselineStatus } from '@/passkit/print/blocks/baseline.ts';
import type { RegionList } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const baselines = {
  info: [
    { id: 'venue', kind: 'heading', text: '{{event.venue}}' },
    { id: 'terms', kind: 'note', text: 'No refunds.', keep: true },
  ],
  foot: [{ id: 'contact', kind: 'note', text: 'Ask.' }],
  lead: [{ id: 'when', kind: 'note', text: 'Tonight.' }],
} as const;
const ctx = { baselines } as never;

const withPaper = (extra: Record<string, unknown> = {}): DesignDoc => {
  const d: DesignDoc = {
    passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
    manifest: structuredClone(EVENT_MANIFEST) as unknown as DesignDoc['manifest'],
    assets: [],
  };
  d.manifest.paper = { schema: 1, size: 'letter', barcode: 'qr', ink: 'mono', ...extra };
  return d;
};
const lists = (d: DesignDoc) =>
  ((d.manifest.paper as { blocks?: { regions: Record<string, RegionList> } }).blocks?.regions ??
    {}) as Record<string, RegionList>;
const ids = (d: DesignDoc, r: string) => lists(d)[r]?.blocks.map((b) => b.id);
const run = (d: DesignDoc, ...ops: Op[]) => ops.reduce((a, o) => applyOpWith(a, o, ctx), d);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof BlockOpError ? e.code : String(e);
  }
  return null;
};
const remove = (id: string): Op => ({ op: 'paper-block-remove', id });

describe('first edit stores the baseline', () => {
  it('tags each copy with from and fromHash, and records base', () => {
    const d = run(withPaper(), remove('venue'));
    const l = lists(d).info as RegionList;
    expect(l.removed).toEqual(['venue']);
    expect(l.base).toBe(baselineHash(baselines.info as never));
    expect(l.blocks[0]).toMatchObject({ id: 'terms', from: 'terms' });
    expect(l.blocks[0]?.fromHash).toMatch(/^[a-f0-9]{16}$/);
  });

  it('upgrades a region stored by the older ops on the next edit', () => {
    const legacy = withPaper({
      blocks: {
        regions: {
          info: {
            blocks: [
              { id: 'venue', from: 'venue', kind: 'heading', text: '{{event.venue}}' },
              { id: 'terms', from: 'terms', kind: 'note', text: 'Mine.' },
            ],
          },
        },
      },
    });
    const d = run(legacy, { op: 'paper-block-nudge', id: 'venue', delta: 1 });
    const l = lists(d).info as RegionList;
    // An edited copy and a changed baseline look alike without `base`: it is not recorded.
    expect(l.base).toBeUndefined();
    expect(l.blocks[0]?.fromHash).toBeUndefined();
    expect(l.blocks[1]?.fromHash).toMatch(/^[a-f0-9]{16}$/);
    expect(baselineStatus(baselines.info as never, l).edited).toEqual(['terms']);
  });

  it('records base when every copy is untouched', () => {
    const legacy = withPaper({
      blocks: {
        regions: {
          info: { blocks: baselines.info.map((b) => ({ ...b, from: b.id })) },
        },
      },
    });
    const d = run(legacy, { op: 'paper-block-nudge', id: 'venue', delta: 1 });
    expect(lists(d).info?.base).toBe(baselineHash(baselines.info as never));
    expect(lists(d).info?.blocks.every((b) => b.fromHash)).toBe(true);
  });

  it('leaves a changed baseline unaccepted when it upgrades', () => {
    const legacy = withPaper({
      blocks: {
        regions: {
          info: { blocks: [{ id: 'venue', from: 'venue', kind: 'heading', text: 'Old' }] },
        },
      },
    });
    const d = run(legacy, { op: 'paper-block-nudge', id: 'venue', delta: 1 });
    expect(lists(d).info?.base).toBeUndefined();
  });
});

describe('paper-block-move', () => {
  it('reorders inside a region and keeps the tags', () => {
    const d = run(withPaper(), { op: 'paper-block-move', id: 'terms', region: 'info', index: 0 });
    expect(ids(d, 'info')).toEqual(['terms', 'venue']);
    expect(lists(d).info?.blocks[0]?.from).toBe('terms');
  });

  it('moves to another region of the face; a baseline block is removed at home and arrives as own', () => {
    const d = run(withPaper(), { op: 'paper-block-move', id: 'venue', region: 'foot', index: 0 });
    expect(ids(d, 'info')).toEqual(['terms']);
    expect(lists(d).info?.removed).toEqual(['venue']);
    expect(ids(d, 'foot')).toEqual(['venue', 'contact']);
    expect(lists(d).foot?.blocks[0]).not.toHaveProperty('from');
  });

  it('refuses a face change on a card', () => {
    const card = withPaper({ size: 'cr80' });
    expect(
      code(() => run(card, { op: 'paper-block-move', id: 'when', region: 'info', index: 0 })),
    ).toBe('BLOCK_CROSS_FACE');
    expect(
      code(() => run(card, { op: 'paper-block-move', id: 'venue', region: 'foot', index: 0 })),
    ).toBe(null);
  });

  it('refuses a region the design does not draw', () => {
    expect(
      code(() =>
        run(withPaper(), { op: 'paper-block-move', id: 'venue', region: 'cutout', index: 0 }),
      ),
    ).toBe('PAPER_BLOCK_REGION');
  });
});

describe('paper-block-duplicate', () => {
  it('copies content after the original with a fresh id and no tags or keep', () => {
    const d = run(
      withPaper(),
      { op: 'paper-block-duplicate', id: 'terms' },
      { op: 'paper-block-duplicate', id: 'terms' },
    );
    expect(ids(d, 'info')).toEqual(['venue', 'terms', 'note-2', 'note-1']);
    const copy = lists(d).info?.blocks[2];
    expect(copy).toMatchObject({ kind: 'note', text: 'No refunds.' });
    expect(copy).not.toHaveProperty('from');
    expect(copy).not.toHaveProperty('keep');
    expect(copy).not.toHaveProperty('fromHash');
  });

  it('fails on a full region and an unknown id', () => {
    const full = run(
      withPaper(),
      ...Array.from({ length: 6 }, (): Op => ({ op: 'paper-block-duplicate', id: 'venue' })),
    );
    expect(code(() => run(full, { op: 'paper-block-duplicate', id: 'venue' }))).toBe(
      'BLOCK_REGION_FULL',
    );
    expect(code(() => run(withPaper(), { op: 'paper-block-duplicate', id: 'nope' }))).toBe(
      'BLOCK_NOT_FOUND',
    );
  });
});

describe('paper-region-reset', () => {
  it('to baseline restores removed blocks, clears tombstones and keeps own blocks after', () => {
    const edited = run(withPaper(), remove('venue'), {
      op: 'paper-block-add',
      region: 'info',
      block: { kind: 'divider' },
    });
    const d = run(edited, { op: 'paper-region-reset', region: 'info', to: 'baseline' });
    expect(ids(d, 'info')).toEqual(['venue', 'terms', 'divider-1']);
    expect(lists(d).info?.removed).toBeUndefined();
    expect(lists(d).info?.base).toBe(baselineHash(baselines.info as never));
  });

  it('to design drops the stored list', () => {
    const d = run(withPaper(), remove('venue'), {
      op: 'paper-region-reset',
      region: 'info',
      to: 'design',
    });
    expect(lists(d).info).toBeUndefined();
  });

  it('needs the design for a baseline reset', () => {
    expect(
      code(() =>
        applyOpWith(withPaper(), { op: 'paper-region-reset', region: 'info', to: 'baseline' }),
      ),
    ).toBe('BLOCK_INVALID');
  });
});
