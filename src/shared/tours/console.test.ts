import { describe, expect, it } from 'vitest';
import { sandboxSkips, tour } from './console.ts';

describe('console tour in a sandbox', () => {
  it('keeps stops 1, 2 and 5', () => {
    const kept = tour.steps.filter((s) => !sandboxSkips.includes(s.target));
    expect(kept.map((s) => tour.steps.indexOf(s) + 1)).toEqual([1, 2, 5]);
  });
});
