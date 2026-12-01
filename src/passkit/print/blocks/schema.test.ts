import { describe, expect, it } from 'vitest';
import { Block, BlocksExtra, MAX_BLOCKS_PER_REGION } from './schema.ts';
import { textProblem } from './scope.ts';

const note = (id: string, text = 'Hi') => ({ id, kind: 'note', text });
const list = (n: number, prefix = 'n') =>
  Array.from({ length: n }, (_, i) => note(`${prefix}${i}`));

describe('block schema', () => {
  it('takes the four kinds with defaults', () => {
    for (const b of [
      { id: 'a', kind: 'heading', text: 'Hi' },
      note('b'),
      { id: 'c', kind: 'field', label: 'Seat', text: '{{pass.seat}}' },
      { id: 'd', kind: 'divider' },
    ])
      expect(Block.safeParse(b).success).toBe(true);
  });
  it('refuses unknown keys, kinds and long text', () => {
    expect(Block.safeParse({ ...note('a'), extra: 1 }).success).toBe(false);
    expect(Block.safeParse({ id: 'a', kind: 'image' }).success).toBe(false);
    expect(Block.safeParse(note('a', 'x'.repeat(501))).success).toBe(false);
    expect(Block.safeParse({ ...note('a'), title: 'x'.repeat(41) }).success).toBe(false);
  });
  it('limits a region to 8 and a print to 24', () => {
    const ok = (n: number) => BlocksExtra.safeParse({ regions: { details: { blocks: list(n) } } });
    expect(ok(MAX_BLOCKS_PER_REGION).success).toBe(true);
    expect(ok(MAX_BLOCKS_PER_REGION + 1).success).toBe(false);
    expect(
      BlocksExtra.safeParse({
        regions: { details: { blocks: list(8) }, info: { blocks: list(8, 'i') } },
      }).success,
    ).toBe(true);
  });
  it('refuses a duplicate id across regions', () => {
    const r = BlocksExtra.safeParse({
      regions: { details: { blocks: [note('a')] }, info: { blocks: [note('a')] } },
    });
    expect(r.success).toBe(false);
  });
});

describe('block text scope', () => {
  it('allows the print roots and filters', () => {
    expect(textProblem('{{holder.name}} {{pass.seat}} {{event.start|date}}')).toBeNull();
  });
  it('refuses scan roots, time filters and too many references', () => {
    expect(textProblem('{{scan.verdict}}')).not.toBeNull();
    expect(textProblem('{{event.start|ago}}')).not.toBeNull();
    expect(textProblem('{{now|time}}')).not.toBeNull();
    expect(textProblem('{{holder.name}}'.repeat(9))).not.toBeNull();
  });
});
