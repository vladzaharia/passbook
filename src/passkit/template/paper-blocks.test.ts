import { describe, expect, it } from 'vitest';
import { PRINT_ENGINE_VERSION } from '../print/version.ts';
import { blockListsOf, fieldKeysIn, upgradeBack } from './paper-blocks.ts';
import { withBindings } from './paper-content-bind.ts';
import { parseExtras } from './paper-extras.ts';

describe('paper.back to blocks', () => {
  it('turns text and field blocks into notes', () => {
    const blocks = upgradeBack([
      { title: 'Rules', text: 'No re-entry.' },
      { fields: ['section', 'backFields.row'] },
    ]);
    expect(blocks.map((b) => b.kind)).toEqual(['note', 'note']);
    expect(blocks[0]).toMatchObject({ id: 'back-1', title: 'Rules', text: 'No re-entry.' });
    expect(blocks[1]).toMatchObject({ text: '{{fields.section}}, {{fields.row}}' });
  });
  it('leaves out text paper cannot bind', () => {
    expect(upgradeBack([{ text: '{{scan.verdict}}' }, { text: 'Kept' }]).map((b) => b.id)).toEqual([
      'back-2',
    ]);
  });
  it('lists only saved regions and the fields they read', () => {
    expect(blockListsOf({})).toEqual({});
    const lists = blockListsOf({
      blocks: {
        regions: {
          info: { blocks: [{ id: 'a', kind: 'note', text: '{{fields.seat}}' }] as never },
        },
      },
    });
    expect(Object.keys(lists)).toEqual(['info']);
    expect(fieldKeysIn(Object.values(lists))).toEqual(['seat']);
  });
});

describe('baseline fields', () => {
  it('binds fields a region slot baseline reads', () => {
    const out: { bound?: Record<string, unknown> } = withBindings({} as never, {
      field: (k) => (k === 'section' ? 'B12' : undefined),
      evalExpr: () => undefined,
      credentials: new Set(),
      slots: [
        {
          id: 'info',
          baseline: [{ id: 'b', kind: 'note', text: '{{fields.section}}' }] as never,
        },
      ],
      design: {},
    });
    expect(out.bound).toMatchObject({ 'field:section': 'B12' });
  });
});

describe('unknown blocks', () => {
  it('skips the block it cannot read and keeps the rest', () => {
    const r = parseExtras({
      blocks: {
        regions: {
          info: {
            blocks: [
              { id: 'a', kind: 'note', text: 'Hi' },
              { id: 'future', kind: 'columns', text: 'x' },
              { id: 'b', kind: 'note', text: 'Bye', newOption: 1 },
              { id: 'c', kind: 'heading', text: 'Ok' },
            ],
          },
        },
      },
    });
    expect(r.bad).toEqual([]);
    expect(r.value.blocks?.regions.info?.blocks.map((b) => b.id)).toEqual(['a', 'c']);
    expect(r.skipped.map((s) => s.id)).toEqual(['future', 'b']);
  });
});

describe('versions', () => {
  it('moved with the blocks', () => {
    expect(PRINT_ENGINE_VERSION).toBe(15);
  });
});
