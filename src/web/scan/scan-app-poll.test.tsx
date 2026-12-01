import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScanApp } from './scan-app.tsx';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ScanApp while unpaired', () => {
  it('keeps the pairing field mounted, focused and filled across session polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const polls = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('/scan/session')) {
          polls();
          // A real round trip: the poll is in flight while the card is on screen.
          await new Promise((resolve) => setTimeout(resolve, 300));
          return json({ code: 'SCANNER_UNAUTHENTICATED', title: 'No', status: 401 }, 401);
        }
        return json({ authenticated: false });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ScanApp />
      </QueryClientProvider>,
    );
    const stage = await screen.findByTestId('scan-pair');
    const field = screen.getByTestId('pair-code');
    const input = (
      field.matches('input') ? field : field.querySelector('input')
    ) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: 'ABCDE' } });
    expect(input.value).toBe('ABCDE');
    for (const ms of [10_500, 10_000, 5_000]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
      expect(polls.mock.calls.length).toBeGreaterThan(1);
      expect(screen.getByTestId('scan-pair')).toBe(stage);
      expect(document.activeElement).toBe(input);
      expect(input.isConnected).toBe(true);
      expect(input.value).toBe('ABCDE');
    }
  });
});
