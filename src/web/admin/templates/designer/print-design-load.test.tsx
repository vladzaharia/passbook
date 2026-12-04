import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '@/generated/print-designs-all.ts';
import { loadDesign } from '@/passkit/print/registry.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { useDesign, useDesigns } from './print-design-load.ts';

vi.mock('@/passkit/print/registry.ts', () => ({ loadDesign: vi.fn() }));

const load = vi.mocked(loadDesign);
const byId = (n: number): PrintDesign => {
  const d = PRINT_DESIGNS[n];
  if (!d) throw new Error(`no design ${n}`);
  return d;
};
/** A load the test settles by hand. */
const deferred = () => {
  let ok!: (d: PrintDesign) => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<PrintDesign>((res, rej) => {
    ok = res;
    fail = rej;
  });
  return { promise, ok, fail };
};

beforeEach(() => load.mockReset());

describe('useDesigns', () => {
  it('is pending until the module arrives, then holds one stable value', async () => {
    const d = byId(0);
    const gate = deferred();
    load.mockReturnValue(gate.promise);
    const { result, rerender } = renderHook(() => useDesigns([d.id]));
    expect(result.current).toMatchObject({ designs: [], settled: false, failed: false });
    await act(async () => gate.ok(d));
    expect(result.current).toMatchObject({ designs: [d], settled: true, failed: false });
    const settled = result.current;
    rerender();
    expect(result.current).toBe(settled);
  });

  it('reports a failure, then really retries', async () => {
    const d = byId(1);
    load.mockRejectedValueOnce(new Error('chunk 404'));
    const { result } = renderHook(() => useDesigns([d.id]));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current).toMatchObject({ designs: [], settled: true });
    load.mockResolvedValue(d);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.designs).toEqual([d]));
    expect(result.current.failed).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never applies a late result for the old id to the new one', async () => {
    const [a, b] = [byId(2), byId(3)];
    const first = deferred();
    const second = deferred();
    load.mockImplementation((id) => (id === a.id ? first.promise : second.promise));
    const { result, rerender } = renderHook(({ id }) => useDesign(id), {
      initialProps: { id: a.id },
    });
    rerender({ id: b.id });
    await act(async () => second.ok(b));
    expect(result.current.design).toBe(b);
    await act(async () => first.ok(a));
    expect(result.current.design).toBe(b);
    rerender({ id: a.id });
    expect(result.current.design).toBe(a);
  });

  it('has nothing to load for an id the index does not list', () => {
    const { result } = renderHook(() => useDesigns(['no-such-design']));
    expect(result.current).toMatchObject({ designs: [], settled: true, failed: false });
    expect(load).not.toHaveBeenCalled();
  });
});
