import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonProgress as TourProgress } from '../../../shared/contracts/tours.ts';
import { setPerson } from '../../lib/person.ts';
import {
  mayDismissWelcome,
  mayWriteProgress,
  mergeProgress,
  readLocal,
  useSetTourProgress,
  useTourProgress,
} from './progress.ts';

const get = vi.fn();
const put = vi.fn();
vi.mock('../../lib/api.ts', () => ({
  api: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) },
}));

const row = (over: Partial<TourProgress> = {}): TourProgress => ({
  tourId: 'console',
  status: 'started',
  step: 1,
  version: 1,
  updatedAt: 10,
  kind: 'tour',
  chapter: 0,
  context: null,
  ...over,
});

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  setPerson('u1');
  localStorage.clear();
  get.mockReset();
  put.mockReset().mockResolvedValue(row());
});
afterEach(() => setPerson(undefined));

describe('mergeProgress', () => {
  it('leaves lesson rows out, so they never light the tours dot', () => {
    const lesson = row({ tourId: 'first-pass', kind: 'lesson', status: 'started' });
    expect(mergeProgress([lesson], {})).toEqual({});
  });

  it('keeps the newer row per tour', () => {
    const local = { console: row({ status: 'dismissed', updatedAt: 20 }) };
    expect(mergeProgress([row({ updatedAt: 5 })], local).console?.status).toBe('dismissed');
    expect(mergeProgress([row({ status: 'done', updatedAt: 30 })], local).console?.status).toBe(
      'done',
    );
  });
});

describe('mergeProgress rank', () => {
  it('a done row beats a started one whatever the clock says', () => {
    const local = { console: row({ status: 'started', updatedAt: 999 }) };
    expect(mergeProgress([row({ status: 'done', updatedAt: 1 })], local).console?.status).toBe(
      'done',
    );
    expect(
      mergeProgress([row({ status: 'started', updatedAt: 1000 })], {
        console: row({ status: 'done', updatedAt: 1 }),
      }).console?.status,
    ).toBe('done');
  });
});

describe('useTourProgress', () => {
  it('answers from the browser copy before the server and settles after it', async () => {
    localStorage.setItem('wl-tours:u1', JSON.stringify({ console: row({ status: 'dismissed' }) }));
    let answer: (v: unknown) => void = () => {};
    get.mockReturnValue(new Promise((r) => (answer = r)));
    const { result } = renderHook(() => useTourProgress(), { wrapper: wrapper() });
    expect(result.current.progress.console?.status).toBe('dismissed');
    expect(result.current.settled).toBe(false);
    answer({ items: [] });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.progress.console?.status).toBe('dismissed');
  });

  it('keeps each person apart', () => {
    localStorage.setItem('wl-tours:u2', JSON.stringify({ console: row() }));
    expect(readLocal()).toEqual({});
  });

  it('does not settle when the read fails', async () => {
    get.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useTourProgress(), { wrapper: wrapper() });
    await waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current.settled).toBe(false);
  });
});

describe('useSetTourProgress', () => {
  it('writes the cache and the browser at once, then the server', async () => {
    get.mockResolvedValue({ items: [] });
    const { result } = renderHook(() => ({ read: useTourProgress(), set: useSetTourProgress() }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.read.settled).toBe(true));
    act(() => result.current.set('console', { status: 'dismissed', step: 2, version: 1 }));
    expect(readLocal().console?.step).toBe(2);
    await waitFor(() => expect(result.current.read.progress.console?.status).toBe('dismissed'));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/v1/me/tours/console', expect.anything(), {
        status: 'dismissed',
        step: 2,
        version: 1,
      }),
    );
  });
});

describe('mayDismissWelcome', () => {
  it('writes only over no row or an offer, never over progress', () => {
    expect(mayDismissWelcome(undefined)).toBe(true);
    expect(mayDismissWelcome(row({ status: 'offered', step: 0 }))).toBe(true);
    for (const status of ['started', 'done', 'dismissed'] as const)
      expect(mayDismissWelcome(row({ status }))).toBe(false);
  });
});

describe('mayWriteProgress', () => {
  it('never lets a replay of a finished tour write a step or a dismissal over done', () => {
    const done = row({ status: 'done', version: 1 });
    expect(mayWriteProgress(done, { status: 'started', version: 1 })).toBe(false);
    expect(mayWriteProgress(done, { status: 'dismissed', version: 1 })).toBe(false);
    expect(mayWriteProgress(done, { status: 'done', version: 1 })).toBe(true);
    expect(mayWriteProgress(done, { status: 'started', version: 2 })).toBe(true);
    expect(mayWriteProgress(row({ status: 'started' }), { status: 'dismissed', version: 1 })).toBe(
      true,
    );
    expect(mayWriteProgress(undefined, { status: 'started', version: 1 })).toBe(true);
  });
});
