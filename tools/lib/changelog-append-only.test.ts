import { describe, expect, it } from 'vitest';
import type { Fragment, Pending } from './changelog.ts';
import { droppedFragmentFailures } from './changelog-append-only.ts';

const entry = (key: string, note = 'n'): Pending => ({
  key,
  class: 'additive',
  operationId: 'op',
  op: 'GET /x',
  change: 'c',
  note,
});
const frag = (...keys: string[]): Fragment => ({
  date: '2026-12-01',
  changes: keys.map((k) => entry(k)),
});

describe('droppedFragmentFailures', () => {
  const base = new Map([['2026-12-01-a.json', frag('k1', 'k2')]]);

  it('passes when nothing changed', () => {
    expect(droppedFragmentFailures(base, base)).toEqual([]);
  });

  it('fails when a fragment on the base is deleted', () => {
    const out = droppedFragmentFailures(base, new Map());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('2026-12-01-a.json');
  });

  it('fails when an entry is dropped', () => {
    const out = droppedFragmentFailures(base, new Map([['2026-12-01-a.json', frag('k1')]]));
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('k2');
  });

  it('passes when a note is reworded', () => {
    const head = new Map([
      [
        '2026-12-01-a.json',
        { date: '2026-12-01', changes: [entry('k1', 'new'), entry('k2', 'new')] },
      ],
    ]);
    expect(droppedFragmentFailures(base, head)).toEqual([]);
  });

  it('passes for a new fragment and new entries', () => {
    const head = new Map([
      ['2026-12-01-a.json', frag('k1', 'k2', 'k3')],
      ['2026-12-02-b.json', frag('z')],
    ]);
    expect(droppedFragmentFailures(base, head)).toEqual([]);
  });
});
