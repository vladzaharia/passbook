import { describe, expect, it } from 'vitest';
import { expand, GROUPS } from './check-combined.ts';

describe('check-combined', () => {
  it('lists only paths that match a file', () => {
    expect(expand().missing).toEqual([]);
  });

  it('gives every group a reason and a path', () => {
    for (const g of GROUPS) {
      expect(g.reason.length).toBeGreaterThan(10);
      expect(g.paths.length).toBeGreaterThan(0);
    }
  });

  it('reports an entry that matches nothing', () => {
    expect(expand([{ reason: 'x', paths: ['tools/no-such-file.test.ts'] }]).missing).toEqual([
      'tools/no-such-file.test.ts',
    ]);
  });
});
