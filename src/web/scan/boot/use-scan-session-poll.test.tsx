import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
import { sessionFixture } from './session.test-support.ts';
import { createCsrfHolder, type SessionPhase, useScanSession } from './use-scan-session.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('useScanSession polling while unpaired', () => {
  it('stays unpaired across polls: the pair card is never swapped for the checking card', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetchFn = vi.fn(async () => {
        // A real round trip: the poll is in flight while the card is on screen.
        await new Promise((resolve) => setTimeout(resolve, 300));
        return json({ code: 'SCANNER_UNAUTHENTICATED', title: 'No', status: 401 }, 401);
      });
      const holder = createCsrfHolder();
      const api = createScanApi({ fetch: fetchFn as unknown as typeof fetch, csrf: holder.get });
      const client = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const seen: SessionPhase[] = [];
      const { result } = renderHook(
        () => {
          const hook = useScanSession(api, holder);
          seen.push(hook.phase);
          return hook;
        },
        { wrapper },
      );
      await waitFor(() => expect(result.current.phase).toBe('unpaired'));
      const first = seen.length;
      const polls = fetchFn.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(fetchFn.mock.calls.length).toBeGreaterThan(polls);
      expect(seen.slice(first).filter((phase) => phase !== 'unpaired')).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

type Answer = () => Response | Promise<Response>;

/** Renders the hook against a fetch that answers `answers.current()` after a 300 ms round trip. */
function setup(answers: { current: Answer }) {
  const fetchFn = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return answers.current();
  });
  const holder = createCsrfHolder();
  const api = createScanApi({ fetch: fetchFn as unknown as typeof fetch, csrf: holder.get });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const seen: SessionPhase[] = [];
  const hook = renderHook(
    () => {
      const value = useScanSession(api, holder);
      seen.push(value.phase);
      return value;
    },
    { wrapper },
  );
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  return { ...hook, seen, tick, fetchFn };
}

const unauth = () => json({ code: 'SCANNER_UNAUTHENTICATED', title: 'No', status: 401 }, 401);
const revoked = () => json({ code: 'SCANNER_REVOKED', title: 'Gone', status: 401 }, 401);
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

describe('useScanSession phase across polls', () => {
  it('unpaired -> ready on the poll that finds the device paired elsewhere', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const answers = { current: unauth as Answer };
      const { result, tick } = setup(answers);
      await waitFor(() => expect(result.current.phase).toBe('unpaired'));
      answers.current = () => json(sessionFixture());
      await tick(10_500);
      await waitFor(() => expect(result.current.phase).toBe('ready'));
      expect(result.current.session?.scanner?.name).toBe('Front door');
    } finally {
      vi.useRealTimers();
    }
  });

  it('unpaired -> network error shows error, not unpaired', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const answers = { current: unauth as Answer };
      const { result, tick } = setup(answers);
      await waitFor(() => expect(result.current.phase).toBe('unpaired'));
      answers.current = offline;
      await tick(10_500);
      await waitFor(() => expect(result.current.phase).toBe('error'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('blocked -> ready when the scanner is unblocked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const answers = { current: revoked as Answer };
      const { result, tick } = setup(answers);
      await waitFor(() => expect(result.current.phase).toBe('blocked'));
      expect(result.current.block).toBe('revoked');
      answers.current = () => json(sessionFixture());
      await tick(10_500);
      await waitFor(() => expect(result.current.phase).toBe('ready'));
      expect(result.current.block).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds error across a pending poll: no error -> loading -> error flicker', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { result, seen, tick, fetchFn } = setup({ current: offline });
      expect(result.current.phase).toBe('loading');
      await waitFor(() => expect(result.current.phase).toBe('error'));
      const first = seen.length;
      const polls = fetchFn.mock.calls.length;
      await tick(25_000);
      expect(fetchFn.mock.calls.length).toBeGreaterThan(polls);
      expect(seen.slice(first).filter((phase) => phase !== 'error')).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
