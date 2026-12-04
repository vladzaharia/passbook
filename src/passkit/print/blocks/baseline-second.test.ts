import { describe, expect, it } from 'vitest';
import { type Baseline, baselineStatus, resetRegion } from './baseline.ts';
import type { Block, RegionList } from './schema.ts';

const note = (id: string, text = id, extra: Partial<Block> = {}): Block =>
  ({ id, kind: 'note', text, ...extra }) as Block;
const tag = (id: string, from: string, text: string): Block => note(id, text, { from });

describe('legacy regions (no base, no fromHash)', () => {
  const baseline: Baseline = [
    note('back-1'),
    note('venue', 'Main hall'),
    note('terms', 'New terms'),
  ];
  const stored: RegionList = {
    blocks: [
      note('back-1'),
      tag('venue', 'venue', 'Main hall'),
      tag('terms', 'terms', 'No refunds'),
    ],
  };
  it('M2: a baseline block whose content changed reads as changed, whatever its kind', () => {
    const s = baselineStatus(baseline, stored);
    expect(s.state).toBe('changed');
    expect(s.code).toBe('PAPER_BASELINE');
  });
  it('a legacy copy equal to the baseline is current', () => {
    const same: RegionList = { blocks: [tag('venue', 'venue', 'Main hall')] };
    expect(baselineStatus([note('venue', 'Main hall')], same).state).toBe('current');
  });
});

describe('reset keeps every edited copy', () => {
  it('N2: two edited copies of one baseline block both stay, the second as a free block', () => {
    const baseline: Baseline = [note('venue', 'Hall'), note('terms')];
    const stored: RegionList = {
      blocks: [tag('venue-2', 'venue', 'Theirs'), tag('venue', 'venue', 'Ours')],
      base: 'a'.repeat(16),
    };
    const r = resetRegion(baseline, stored);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const texts = r.value.list.blocks.map((b) => (b as { text?: string }).text);
    expect(texts).toContain('Theirs');
    expect(texts).toContain('Ours');
    expect(r.value.list.blocks.filter((b) => b.from === 'venue')).toHaveLength(1);
    expect(r.value.keptEdited.sort()).toEqual(['venue', 'venue-2']);
    expect(new Set(r.value.list.blocks.map((b) => b.id)).size).toBe(r.value.list.blocks.length);
  });
});
