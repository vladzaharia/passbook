import { describe, expect, it } from 'vitest';
import { PRINT_ENGINE_VERSION } from '../print/version.ts';
import { blockListsOf, fieldKeysIn, upgradeBack } from './paper-blocks.ts';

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
    expect(fieldKeysIn(lists)).toEqual(['seat']);
  });
});

describe('versions', () => {
  it('moved with the blocks', () => {
    expect(PRINT_ENGINE_VERSION).toBe(6);
  });
});
