import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHeldOrg } from './use-held-org.ts';

type Args = { org: string | null; settled: boolean; lesson: boolean };
const run = (initial: Args) =>
  renderHook((a: Args) => useHeldOrg(a.org, a.settled, a.lesson), { initialProps: initial });

describe('useHeldOrg', () => {
  it('keeps the org through an unscoped redirect while a lesson runs', () => {
    const { result, rerender } = run({ org: 'o1', settled: false, lesson: true });
    rerender({ org: null, settled: false, lesson: true });
    expect(result.current).toBe('o1');
  });

  it('lets the org go on a platform page or past the grace', () => {
    const { result, rerender } = run({ org: 'o1', settled: false, lesson: true });
    rerender({ org: null, settled: true, lesson: true });
    expect(result.current).toBeNull();
  });

  it('lets the org go with no lesson', () => {
    const { result, rerender } = run({ org: 'o1', settled: false, lesson: false });
    rerender({ org: null, settled: false, lesson: false });
    expect(result.current).toBeNull();
  });
});
