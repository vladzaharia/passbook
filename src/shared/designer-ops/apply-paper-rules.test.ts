import { describe, expect, it } from 'vitest';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import type { RegionFaces, RegionRules } from '@/shared/designer-ops/apply-paper-blocks.ts';
import { code, expectSound, ids, withPaper } from '@/shared/designer-ops/paper-ops-fixtures.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const bases = {
  lead: [{ id: 'when', kind: 'note', text: 'Tonight.' }],
  details: [{ id: 'rule', kind: 'note', text: 'Rule.' }],
} as Record<string, Block[]>;
const faces: RegionFaces = { lead: 'front', details: 'front' };
const rules: RegionRules = {
  lead: { allow: ['note', 'heading'], cap: 3 },
  details: { allow: ['note', 'heading', 'code'], cap: 8 },
};
const go = (d: ReturnType<typeof withPaper>, o: Op) => {
  const next = applyOpWith(d, o, { baselines: bases as never, faces, rules });
  expectSound(next, bases);
  return next;
};
const note = (id: string, extra: object = {}) => ({ id, kind: 'note', text: id, ...extra });
const add = (region: string, block: object) => ({ op: 'paper-block-add', region, block }) as Op;

describe('ops follow the region rules', () => {
  const d = withPaper({ size: 'cr80' });

  it("refuses a kind the region's slot does not allow, with the codes save uses", () => {
    expect(code(() => go(d, add('lead', { id: 'c', kind: 'divider' })))).toBe('PAPER_BLOCK_REGION');
    expect(code(() => go(d, add('lead', { id: 'c', kind: 'code', link: 'org-site' })))).toBe(
      'PAPER_BLOCK_CODE',
    );
    expect(
      code(() => go(d, add('details', { id: 'c', kind: 'code', link: 'org-site' }))),
    ).toBeNull();
    const withDivider = go(d, add('details', { id: 'dv', kind: 'heading', text: 'x' }));
    expect(
      code(() =>
        go(withDivider, { op: 'paper-block-move', id: 'dv', region: 'lead', index: 0 } as Op),
      ),
    ).toBeNull();
  });

  it('holds a card front lead to three blocks on add, duplicate and move', () => {
    const two = go(go(d, add('lead', note('n1'))), add('lead', note('n2')));
    expect(ids(two, 'lead')).toEqual(['when', 'n1', 'n2']);
    expect(code(() => go(two, add('lead', note('n3'))))).toBe('BLOCK_REGION_FULL');
    expect(code(() => go(two, { op: 'paper-block-duplicate', id: 'n1' } as Op))).toBe(
      'BLOCK_REGION_FULL',
    );
    const mv = { op: 'paper-block-move', id: 'rule', region: 'lead', index: 0 } as Op;
    expect(code(() => go(two, mv))).toBe('BLOCK_REGION_FULL');
    // A kept block may pass the cap, as fitting allows; the others still count.
    expect(code(() => go(two, add('lead', note('n3', { keep: true }))))).toBeNull();
    expect(code(() => go(d, add('details', note('n3'))))).toBeNull();
  });

  it('holds a reset to the cap', () => {
    const tight: RegionRules = {
      lead: { allow: ['note'], cap: 1 },
      details: rules.details as never,
    };
    const two = applyOpWith(d, add('lead', note('own')), {
      baselines: bases as never,
      faces,
      rules,
    });
    const reset = { op: 'paper-region-reset', region: 'lead', to: 'baseline' } as Op;
    expect(
      code(() => applyOpWith(two, reset, { baselines: bases as never, faces, rules: tight })),
    ).toBe('BLOCK_REGION_FULL');
  });
});
