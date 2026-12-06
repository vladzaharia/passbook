import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionFixture } from './boot/session.test-support.ts';
import { ScanApp } from './scan-app.tsx';

const renders = vi.hoisted(() => ({ n: 0 }));
vi.mock('./practice-ui/practice-layer.tsx', async (orig) => {
  const m = await orig<typeof import('./practice-ui/practice-layer.tsx')>();
  return {
    ...m,
    usePracticeLayer: (a: Parameters<typeof m.usePracticeLayer>[0]) => {
      renders.n++;
      return m.usePracticeLayer(a);
    },
  };
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('ScanApp on a Live session', () => {
  it('does not re-render over and over from the practice layer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('/scan/session')) return json(sessionFixture());
        if (url.includes('/scan/device/type')) return json({ type: 'scanner', configEpoch: 0 });
        return json([]);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ScanApp />
      </QueryClientProvider>,
    );
    await screen.findByTestId('scan-dock', undefined, { timeout: 5000 });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    const settled = renders.n;
    expect(settled).toBeGreaterThan(0);
    expect(settled).toBeLessThan(25);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(renders.n).toBe(settled);
  });
});
