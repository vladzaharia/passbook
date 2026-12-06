import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdapter, type EntityAdapter } from './adapter.ts';
import { createObserver, OBSERVE_DEBOUNCE_MS, OBSERVE_MAX_WAIT_MS } from './observe.ts';

const SCOPE = { orgId: 'o1' };
let qc: QueryClient;
let rows: { id: string }[];
let fetches: number;

beforeEach(() => {
  vi.useFakeTimers();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rows = [{ id: 'a' }];
  fetches = 0;
});
afterEach(() => vi.useRealTimers());

const thing = (over: Partial<Parameters<typeof createAdapter>[0]> = {}): EntityAdapter =>
  createAdapter({
    kind: 'thing',
    roots: [['feat', 'things']],
    fetch: async () => {
      fetches++;
      return { items: rows };
    },
    ...over,
  });

function setup(
  over: {
    kinds?: string[];
    scope?: typeof SCOPE | null;
    adapters?: Record<string, EntityAdapter>;
  } = {},
) {
  const onChange = vi.fn();
  const warn = vi.fn();
  const observer = createObserver({
    qc,
    adapters: over.adapters ?? { thing: thing() },
    kinds: () => over.kinds ?? ['thing'],
    scope: () => (over.scope === undefined ? SCOPE : over.scope),
    onChange,
    warn,
  });
  return { onChange, warn, observer };
}

const flush = () => vi.advanceTimersByTimeAsync(OBSERVE_DEBOUNCE_MS);

/** A mutation that succeeds, the way a feature's `useMutation` would. */
const mutate = () =>
  qc
    .getMutationCache()
    .build(qc, { mutationFn: async () => 'ok' })
    .execute(undefined);

describe('queries', () => {
  it('re-runs once, debounced, when a watched cache gets an answer', async () => {
    const { onChange } = setup();
    await qc.fetchQuery({
      queryKey: ['feat', 'things', 'list'],
      queryFn: async () => ({ items: rows }),
    });
    await qc.fetchQuery({
      queryKey: ['feat', 'things', 'detail'],
      queryFn: async () => ({ id: 'a' }),
    });
    expect(onChange).not.toHaveBeenCalled();
    await flush();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(fetches).toBe(0);
  });

  it('ignores other caches, other updates and kinds the check does not read', async () => {
    const { onChange } = setup({ kinds: [] });
    await qc.fetchQuery({ queryKey: ['feat', 'things'], queryFn: async () => 1 });
    const other = setup({ adapters: { thing: thing() }, kinds: ['thing'] });
    await qc.fetchQuery({ queryKey: ['elsewhere'], queryFn: async () => 1 });
    await qc.fetchQuery({ queryKey: ['feat'], queryFn: async () => 1 });
    await qc.invalidateQueries({ queryKey: ['feat', 'things'] });
    await flush();
    expect(onChange).not.toHaveBeenCalled();
    expect(other.onChange).not.toHaveBeenCalled();
  });

  it('skips a kind with no adapter', async () => {
    const { onChange } = setup({ kinds: ['ghost'] });
    await qc.fetchQuery({ queryKey: ['feat', 'things'], queryFn: async () => 1 });
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('mutations', () => {
  it('refreshes the watched kinds after a success, then re-runs once', async () => {
    const { onChange, observer } = setup();
    rows = [{ id: 'a' }, { id: 'b' }];
    await mutate();
    expect(fetches).toBe(0);
    await flush();
    expect(fetches).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(qc.getQueryData(['lesson', 'entity', 'thing', 'o1'])).toEqual({ items: rows });
    observer.stop();
  });

  it('batches several mutations and triggers into one refresh', async () => {
    const { onChange, observer } = setup();
    await mutate();
    await mutate();
    observer.trigger();
    await flush();
    expect(fetches).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('refreshes again when a mutation lands while a refresh is in flight', async () => {
    const releases: Array<() => void> = [];
    const seen: string[][] = [];
    const slow = thing({
      fetch: () =>
        new Promise((resolve) => {
          const snapshot = [...rows];
          releases.push(() => resolve({ items: snapshot }));
        }),
    });
    const { onChange, observer } = setup({ adapters: { thing: slow } });
    onChange.mockImplementation(() =>
      seen.push(
        (
          qc.getQueryData(['lesson', 'entity', 'thing', 'o1']) as { items: { id: string }[] }
        ).items.map((r) => r.id),
      ),
    );
    await mutate();
    await flush();
    expect(releases).toHaveLength(1);
    rows = [{ id: 'a' }, { id: 'b' }];
    await mutate();
    await flush();
    expect(releases).toHaveLength(1);
    releases[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
    expect(releases).toHaveLength(2);
    releases[1]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([['a', 'b']]);
    observer.stop();
  });

  it('ignores the lesson own writes, and still counts every other mutation', async () => {
    const { onChange } = setup();
    await qc
      .getMutationCache()
      .build(qc, { mutationKey: ['lesson', 'progress'], mutationFn: async () => 'ok' })
      .execute(undefined);
    await flush();
    expect(fetches).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
    await qc
      .getMutationCache()
      .build(qc, { mutationKey: ['admin', 'passes'], mutationFn: async () => 'ok' })
      .execute(undefined);
    await flush();
    expect(fetches).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a failed mutation changes nothing', async () => {
    const { onChange } = setup();
    await qc
      .getMutationCache()
      .build(qc, {
        mutationFn: async () => {
          throw new Error('no');
        },
      })
      .execute(undefined)
      .catch(() => undefined);
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('warns with a stable code when a refresh fails, and still re-runs', async () => {
    const bad = thing({
      fetch: async () => {
        throw new Error('down');
      },
    });
    const { onChange, warn } = setup({ adapters: { thing: bad } });
    await mutate();
    await flush();
    expect(warn).toHaveBeenCalledWith('lesson.refresh_failed', expect.any(Error));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('with no scope there is nothing to refresh, but the check still re-runs', async () => {
    const { onChange } = setup({ scope: null });
    await mutate();
    await flush();
    expect(fetches).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('falls back to console.warn when no logger is given', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = thing({
      fetch: async () => {
        throw new Error('down');
      },
    });
    const observer = createObserver({
      qc,
      adapters: { thing: bad },
      kinds: () => ['thing'],
      scope: () => SCOPE,
      onChange: vi.fn(),
    });
    await mutate();
    await flush();
    expect(spy).toHaveBeenCalledWith('lesson.refresh_failed', expect.any(Error));
    observer.stop();
    spy.mockRestore();
  });
});

describe('stop', () => {
  it('drops a pending run, and ignores later changes and triggers', async () => {
    const { onChange, observer } = setup();
    observer.trigger();
    observer.stop();
    await flush();
    observer.trigger();
    await mutate();
    await qc.fetchQuery({ queryKey: ['feat', 'things'], queryFn: async () => 1 });
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stopping while a refresh is in flight skips its re-run', async () => {
    let release: () => void = () => undefined;
    const slow = thing({
      fetch: () =>
        new Promise((resolve) => {
          release = () => resolve({ items: rows });
        }),
    });
    const { onChange, observer } = setup({ adapters: { thing: slow } });
    await mutate();
    await flush();
    observer.stop();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stopping with nothing pending is harmless', () => {
    const { observer } = setup();
    expect(() => observer.stop()).not.toThrow();
  });
});

describe('trigger', () => {
  it('restarts the wait on each call', async () => {
    const { onChange, observer } = setup();
    observer.trigger();
    await vi.advanceTimersByTimeAsync(OBSERVE_DEBOUNCE_MS - 1);
    observer.trigger();
    await vi.advanceTimersByTimeAsync(OBSERVE_DEBOUNCE_MS - 1);
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('runs within the max wait even when changes never stop', async () => {
    const { onChange, observer } = setup();
    for (let spent = 0; spent < OBSERVE_MAX_WAIT_MS - 100; spent += 100) {
      observer.trigger();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(onChange).not.toHaveBeenCalled();
    observer.trigger();
    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).toHaveBeenCalledTimes(1);
    observer.stop();
  });

  it('honours a custom wait', async () => {
    const onChange = vi.fn();
    const observer = createObserver({
      qc,
      adapters: {},
      kinds: () => [],
      scope: () => SCOPE,
      onChange,
      debounceMs: 10,
    });
    observer.trigger();
    await vi.advanceTimersByTimeAsync(10);
    expect(onChange).toHaveBeenCalledTimes(1);
    observer.stop();
  });
});
