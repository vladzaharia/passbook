import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonProgress } from '../../../shared/contracts/tours.ts';
import { setPerson } from '../../lib/person.ts';
import {
  LESSONS_KEY,
  mergeLessonProgress,
  readLocal,
  useLessonProgress,
  useSetLessonProgress,
  writeLocal,
} from './progress.ts';

const get = vi.fn();
const put = vi.fn();
vi.mock('../../lib/api.ts', () => ({
  api: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) },
}));

const row = (over: Partial<LessonProgress> = {}): LessonProgress => ({
  tourId: 'first-pass',
  kind: 'lesson',
  status: 'started',
  step: 1,
  version: 1,
  chapter: 0,
  context: null,
  updatedAt: 10,
  ...over,
});

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

beforeEach(() => {
  setPerson('u1');
  localStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  get.mockReset();
  put.mockReset().mockResolvedValue(row());
});
afterEach(() => setPerson(undefined));

describe('mergeLessonProgress', () => {
  const winner = (server: Partial<LessonProgress>, local: Partial<LessonProgress>) => {
    const from = { sessionId: '8f14e45f-ceea-467a-9575-0d1d6d1e3a11' };
    const out = mergeLessonProgress([row({ updatedAt: 1, ...server, context: from })], {
      'first-pass': row({ updatedAt: 2, ...local }),
    });
    return out['first-pass']?.context ? 'server' : 'local';
  };

  // The clocks disagree on purpose: the older clock wins whenever an earlier rule decides.
  it.each([
    ['a later version', { version: 2 }, { version: 1, step: 9 }, 'server'],
    ['an earlier version', { version: 1, step: 9 }, { version: 2 }, 'local'],
    ['a finished status', { status: 'done' }, { status: 'started', step: 9 }, 'server'],
    ['a lesser status', { status: 'offered' }, { status: 'started' }, 'local'],
    ['a later chapter', { chapter: 2, step: 0 }, { chapter: 1, step: 9 }, 'server'],
    ['an earlier chapter', { chapter: 0 }, { chapter: 1 }, 'local'],
    ['a later step', { step: 5 }, { step: 4 }, 'server'],
    ['an earlier step', { step: 1 }, { step: 3 }, 'local'],
    ['a later time', { updatedAt: 20 }, { updatedAt: 10 }, 'server'],
    ['an earlier time', { updatedAt: 5 }, { updatedAt: 10 }, 'local'],
  ] as const)('%s', (_name, server, local, want) => {
    expect(winner(server, local)).toBe(want);
  });

  it('adds a lesson the browser lacks, and drops tour rows', () => {
    const out = mergeLessonProgress([row(), row({ tourId: 'console', kind: 'tour' })], {});
    expect(Object.keys(out)).toEqual(['first-pass']);
  });
});

describe('local copy', () => {
  it('round-trips, and keeps only this lesson row under its own id', () => {
    writeLocal({ 'first-pass': row(), other: row({ tourId: 'first-pass' }) });
    expect(Object.keys(readLocal())).toEqual(['first-pass']);
  });

  it('drops tour rows and rows that do not parse', () => {
    localStorage.setItem(
      'wl-lessons:u1',
      JSON.stringify({ a: row({ tourId: 'aa', kind: 'tour' }), b: { nope: 1 } }),
    );
    expect(readLocal()).toEqual({});
  });

  it('reads nothing from bad JSON, and a blocked write is silent', () => {
    localStorage.setItem('wl-lessons:u1', '{nope');
    expect(readLocal()).toEqual({});
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => writeLocal({ 'first-pass': row() })).not.toThrow();
    set.mockRestore();
  });
});

describe('useLessonProgress', () => {
  it('serves the browser copy at first, then the merge once the server answers', async () => {
    writeLocal({ 'first-pass': row({ step: 3 }) });
    get.mockResolvedValue({
      items: [
        row({ step: 1 }),
        row({ tourId: 'console', kind: 'tour' }),
        row({ tourId: 'second', step: 2 }),
      ],
    });
    const { result } = renderHook(() => useLessonProgress(), { wrapper });
    expect(result.current.settled).toBe(false);
    expect(result.current.progress['first-pass']?.step).toBe(3);
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(Object.keys(result.current.progress).sort()).toEqual(['first-pass', 'second']);
    expect(readLocal().second?.step).toBe(2);
  });

  it('reads the server answer leniently: v1 rows come back as tours', async () => {
    get.mockImplementation(async (_p: string, schema: { parse(v: unknown): unknown }) =>
      schema.parse({
        items: [{ tourId: 'console', status: 'done', step: 2, version: 1, updatedAt: 1 }],
      }),
    );
    const { result } = renderHook(() => useLessonProgress(), { wrapper });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.progress).toEqual({});
  });

  it('stays unsettled on a failed read, and does not read when disabled', async () => {
    get.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useLessonProgress(), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(result.current.settled).toBe(false);
    get.mockClear();
    renderHook(() => useLessonProgress(false), { wrapper });
    expect(get).not.toHaveBeenCalled();
  });
});

describe('useSetLessonProgress', () => {
  const next = { status: 'started', step: 4, version: 1, chapter: 1, context: null } as const;

  it('records the row at once, then writes it to the server', async () => {
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() =>
      result.current('first-pass', {
        ...next,
        context: { deviceId: '8f14e45f-ceea-467a-9575-0d1d6d1e3a11' },
      }),
    );
    const held = qc.getQueryData<Record<string, LessonProgress>>(LESSONS_KEY)?.['first-pass'];
    expect(held).toMatchObject({
      kind: 'lesson',
      chapter: 1,
      step: 4,
      context: { deviceId: '8f14e45f-ceea-467a-9575-0d1d6d1e3a11' },
    });
    expect(readLocal()['first-pass']?.step).toBe(4);
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]?.[0]).toBe('/api/v1/me/tours/first-pass');
  });

  it('names the org on a write that carries a context', async () => {
    window.history.pushState({}, '', '/admin/o/org-7/passes');
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() =>
      result.current('first-pass', {
        ...next,
        context: { deviceId: '8f14e45f-ceea-467a-9575-0d1d6d1e3a11' },
      }),
    );
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]?.[0]).toBe('/api/v1/me/tours/first-pass?orgId=org-7');
    window.history.pushState({}, '', '/');
  });

  it('does not write a replay over a finished lesson, but writes a fresh start', async () => {
    writeLocal({ 'first-pass': row({ status: 'done' }) });
    qc.setQueryData(LESSONS_KEY, { 'first-pass': row({ status: 'done' }) });
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() => result.current('first-pass', next));
    expect(put).not.toHaveBeenCalled();
    act(() => result.current('first-pass', { ...next, restart: true }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[2]).toMatchObject({ status: 'started', restart: true });
  });

  it('sends no context as null on the row', () => {
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() => result.current('first-pass', { status: 'started', step: 0, version: 1, chapter: 0 }));
    expect(
      qc.getQueryData<Record<string, LessonProgress>>(LESSONS_KEY)?.['first-pass']?.context,
    ).toBeNull();
  });

  it('merges the server row in on success', async () => {
    put.mockResolvedValue(row({ step: 9, chapter: 1, updatedAt: Date.now() + 1000 }));
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() => result.current('first-pass', next));
    await waitFor(() =>
      expect(
        qc.getQueryData<Record<string, LessonProgress>>(LESSONS_KEY)?.['first-pass']?.step,
      ).toBe(9),
    );
  });

  it('a replay of a finished lesson is not written', () => {
    writeLocal({ 'first-pass': row({ status: 'done' }) });
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() => result.current('first-pass', next));
    expect(put).not.toHaveBeenCalled();
    expect(readLocal()['first-pass']?.status).toBe('done');
  });

  it('a failed write warns with a stable code', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    put.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useSetLessonProgress(), { wrapper });
    act(() => result.current('first-pass', next));
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith('lessons.save_failed', expect.any(Error)),
    );
    warn.mockRestore();
  });
});
