import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHeldOrg } from './use-held-org.ts';

type Args = { org: string | null; scope: boolean; lesson: boolean };
const run = (initial: Args) =>
  renderHook((a: Args) => useHeldOrg(a.org, a.scope, a.lesson), { initialProps: initial });

describe('useHeldOrg', () => {
  it('keeps the org through a scopeless redirect while a lesson runs', () => {
    const { result, rerender } = run({ org: 'o1', scope: true, lesson: true });
    rerender({ org: null, scope: false, lesson: true });
    expect(result.current).toBe('o1');
  });

  it('lets the org go on a platform page', () => {
    const { result, rerender } = run({ org: 'o1', scope: true, lesson: true });
    rerender({ org: null, scope: true, lesson: true });
    expect(result.current).toBeNull();
  });

  it('lets the org go with no lesson', () => {
    const { result, rerender } = run({ org: 'o1', scope: true, lesson: false });
    rerender({ org: null, scope: false, lesson: false });
    expect(result.current).toBeNull();
  });
});
