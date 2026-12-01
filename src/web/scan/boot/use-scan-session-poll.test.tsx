import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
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
