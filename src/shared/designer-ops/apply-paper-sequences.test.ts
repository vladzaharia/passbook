import { describe, expect, it } from 'vitest';
import { switchDesign } from '@/passkit/print/blocks/baseline-switch.ts';
import type { BlockRegion } from '@/passkit/print/blocks/schema.ts';
import {
  baselines,
  code,
  expectSound,
  ids,
  lists,
  remove,
  run,
  withPaper,
} from '@/shared/designer-ops/paper-ops-fixtures.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const move = (id: string, region: string, index = 0): Op =>
  ({ op: 'paper-block-move', id, region, index }) as Op;
const reset = (region: string, to: 'baseline' | 'design'): Op =>
  ({ op: 'paper-region-reset', region, to }) as Op;
const add = (region: string, block: object): Op => ({ op: 'paper-block-add', region, block }) as Op;

describe('two-op sequences keep ids unique and tombstones honest', () => {
  it('add then remove leaves no tombstone for an own block', () => {
    const d = run(withPaper(), add('info', { kind: 'divider' }), remove('divider-1'));
    expect(ids(d, 'info')).toEqual(['venue', 'terms']);
    expect(lists(d).info?.removed).toBeUndefined();
  });

  it('refuses an id a drawn baseline of another region holds, and one a tombstone names', () => {
    expect(code(() => run(withPaper(), add('info', { id: 'contact', kind: 'divider' })))).toBe(
      'BLOCK_ID_TAKEN',
    );
    expect(
      code(() => run(withPaper(), remove('venue'), add('info', { id: 'venue', kind: 'divider' }))),
    ).toBe('BLOCK_ID_TAKEN');
  });

  it('remove then restore brings the design block back and clears the tombstone', () => {
    const d = run(
      withPaper(),
      remove('venue'),
      add('info', { kind: 'heading', text: 'x', from: 'venue' }),
    );
    expect(ids(d, 'info')).toEqual(['venue', 'terms']);
    expect(lists(d).info?.removed).toBeUndefined();
    expect(lists(d).info?.blocks[0]?.from).toBe('venue');
  });

  it('move a design block out, then reset its home to the design: two blocks, two ids', () => {
    const d = run(withPaper(), move('venue', 'foot'), reset('info', 'design'));
    expect(lists(d).info).toBeUndefined();
    expect(ids(d, 'foot')).toEqual(['heading-1', 'contact']);
    // The home draws the design's venue; the org's copy has its own id and no link to it.
    expect(lists(d).foot?.blocks[0]).not.toHaveProperty('from');
  });

  it('move out, then restore at home: the design block returns beside the org copy', () => {
    const d = run(
      withPaper(),
      move('venue', 'foot'),
      add('info', { kind: 'heading', text: 'x', from: 'venue' }),
    );
    expect(ids(d, 'info')).toContain('venue');
    expect(ids(d, 'foot')).toContain('heading-1');
    expect(lists(d).info?.removed).toBeUndefined();
  });

  it('move out and back: an own block returns, the tombstone stays, no link regained', () => {
    const d = run(withPaper(), move('venue', 'foot'), move('heading-1', 'info', 0));
    expect(ids(d, 'info')).toEqual(['heading-1', 'terms']);
    expect(lists(d).info?.removed).toEqual(['venue']);
    expect(lists(d).info?.blocks[0]).not.toHaveProperty('from');
  });

  it('move a design block out of a region at the tombstone limit fails at the op', () => {
    const many = Array.from({ length: 16 }, (_, i) => `gone-${i}`);
    const full = withPaper({
      blocks: {
        regions: {
          info: {
            blocks: [{ id: 'venue', from: 'venue', kind: 'heading', text: '{{event.venue}}' }],
            removed: many,
          },
        },
      },
    });
    expect(code(() => run(full, move('venue', 'foot')))).toBe('PAPER_BASELINE_TOMBSTONES');
  });

  it('reset to design discards a block moved in and leaves other regions tombstones alone', () => {
    const d = run(withPaper(), move('venue', 'foot'), reset('foot', 'design'));
    expect(lists(d).foot).toBeUndefined();
    expect(lists(d).info?.removed).toEqual(['venue']);
    expect(ids(d, 'info')).toEqual(['terms']);
  });

  it('reset to baseline keeps a block moved in, after the design blocks', () => {
    const d = run(withPaper(), move('venue', 'foot'), reset('foot', 'baseline'));
    expect(ids(d, 'foot')).toEqual(['contact', 'heading-1']);
    expect(lists(d).info?.removed).toEqual(['venue']);
  });

  it('duplicate, edit the copy, then reset: the original and the edit stay apart', () => {
    const d = run(
      withPaper(),
      { op: 'paper-block-duplicate', id: 'terms' },
      { op: 'paper-block-set', id: 'note-1', patch: { text: 'Changed.' } },
      reset('info', 'baseline'),
    );
    expect(ids(d, 'info')).toEqual(['venue', 'terms', 'note-1']);
  });

  it('a legacy back is upgraded into its region before the edit', () => {
    const d = run(withPaper({ back: [{ text: 'Bring ID' }] }), remove('venue'));
    expect(ids(d, 'info')).toEqual(['back-1', 'terms']);
    expect(lists(d).info?.removed).toEqual(['venue']);
    expect(d.manifest.paper).not.toHaveProperty('back');
  });

  it('a design switch after a move keeps ids unique under the new baselines', () => {
    const d = run(withPaper(), move('venue', 'foot'), remove('terms'));
    const to = {
      ...baselines,
      info: [
        { id: 'venue', kind: 'heading', text: 'New venue' },
        { id: 'terms', kind: 'note', text: 'No refunds.', keep: true },
      ],
    };
    const paper = d.manifest.paper as { blocks: { regions: never } };
    const { regions } = switchDesign({
      stored: paper.blocks.regions,
      from: baselines as never,
      to: to as never,
      drawn: new Set(Object.keys(to) as BlockRegion[]),
    });
    const next = withPaper({ blocks: { regions } });
    expectSound(next, to);
  });
});
