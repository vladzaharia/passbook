import { describe, expect, it } from 'vitest';
import { applyEdits, type SlotEdits } from './layout-edits.ts';

const placed = (id: string, type: string) =>
  ({ slot: { id, type, bind: { field: 'a' } } }) as never;

describe('slot edits', () => {
  const edits: SlotEdits = new Map([
    ['c', { hide: true }],
    ['t', { bind: { field: 'other' }, label: 'Mine' }],
    ['x', { hide: true }],
    ['k', { bind: { field: 'other' }, label: 'Mine' }],
  ]);

  it('ignores edits aimed at code and typed slots', () => {
    const list = [placed('c', 'code'), placed('t', 'typed')];
    expect(applyEdits(list, edits)).toEqual(list);
  });

  it('ignores a stored edit of the footer and of a decor slot', () => {
    const list = [placed('c', 'meta'), placed('t', 'fill'), placed('x', 'credit')];
    expect(applyEdits(list, edits)).toEqual(list);
  });

  it('still applies an edit to an ordinary slot', () => {
    expect(applyEdits([placed('x', 'text')], edits)).toEqual([]);
    const [out] = applyEdits([placed('k', 'text')], edits) as unknown as {
      slot: { bind: unknown; label: string };
    }[];
    expect(out?.slot.bind).toEqual({ field: 'other' });
    expect(out?.slot.label).toBe('edit.k');
  });
});
