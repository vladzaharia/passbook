import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  type ErrorComponentProps,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { lazy } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorCardCopy } from '@/shared/copy/error-card.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { installChunkReload } from '../../lib/chunk-reload.ts';
import { ApiError } from '../../lib/errors.ts';
import { AppProviders } from '../../lib/providers.tsx';
import { createQueryClient } from '../../lib/query-client.ts';
import { ChunkBoundary } from './chunk-boundary.tsx';
import { RouteError } from './error-pages.tsx';

const setOnline = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);

async function show(node: React.ReactNode) {
  const root = createRootRoute({ component: () => node });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <AppProviders queryClient={createQueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await router.load();
}

const props = (error: unknown, reset = () => {}) =>
  ({ error, reset, info: undefined }) as unknown as ErrorComponentProps;

afterEach(() => vi.restoreAllMocks());

describe('offline', () => {
  it('shows the offline card when a page chunk cannot load without a network', async () => {
    setOnline(false);
    await show(<RouteError {...props(new Error('Failed to fetch dynamically imported module'))} />);
    expect(await screen.findByRole('heading', { name: STATE_COPY.offline })).toBeInTheDocument();
    expect(document.querySelector('[data-error-stage="offline"]')).not.toBeNull();
  });

  it('shows the offline card for a request that never answered', async () => {
    setOnline(false);
    const error = new ApiError({ status: 0, code: 'network', detail: STATE_COPY.network });
    await show(<RouteError {...props(error)} />);
    expect(await screen.findByRole('heading', { name: STATE_COPY.offline })).toBeInTheDocument();
  });

  it('retries the route once when the connection returns; a second failure does not retry', async () => {
    setOnline(false);
    const reset = vi.fn();
    const error = new ApiError({ status: 0, code: 'network', detail: STATE_COPY.network });
    await show(<RouteError {...props(error, reset)} />);
    await screen.findByRole('heading', { name: STATE_COPY.offline });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe('stale app', () => {
  beforeEach(() => {
    sessionStorage.clear();
    installChunkReload();
  });

  const markReloaded = () => {
    sessionStorage.setItem('chunk-reload', '1');
    installChunkReload();
  };

  it('shows the stale-app card when a chunk still fails online after the one reload', async () => {
    setOnline(true);
    markReloaded();
    await show(<RouteError {...props(new Error('Failed to fetch dynamically imported module'))} />);
    expect(
      await screen.findByRole('heading', { name: errorCardCopy('stale-app', 'holder').title }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: STATE_COPY.reload })).toBeInTheDocument();
  });

  it('says nothing about an update before the reload has happened', async () => {
    setOnline(true);
    await show(<RouteError {...props(new Error('Failed to fetch dynamically imported module'))} />);
    expect(screen.queryByText(STATE_COPY.staleApp)).toBeNull();
    expect(await screen.findByRole('button', { name: /Reload|Try again/ })).toBeInTheDocument();
  });

  it('never reloads twice: the marker stops a second reload', () => {
    setOnline(true);
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ reload } as unknown as Location);
    window.dispatchEvent(new Event('vite:preloadError'));
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('draws the entry still and the reload action with no chunk and no request', async () => {
    setOnline(true);
    markReloaded();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = lazy(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    );
    render(
      <ChunkBoundary>
        <Broken />
      </ChunkBoundary>,
    );
    const card = await screen.findByRole('alert');
    expect(card).toHaveAttribute('data-error-card', 'stale-app');
    expect(card.querySelector('svg[data-still="stale-app"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: STATE_COPY.staleApp })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: STATE_COPY.reload })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the entry card is a plain failure before any reload', async () => {
    setOnline(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = lazy(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    );
    render(
      <ChunkBoundary>
        <Broken />
      </ChunkBoundary>,
    );
    expect(await screen.findByRole('alert')).toHaveAttribute('data-error-card', 'failed');
    expect(screen.getByRole('heading', { name: STATE_COPY.errorTitle })).toBeInTheDocument();
  });

  it('draws the offline card from the entry when the chunk fails offline', async () => {
    setOnline(false);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = lazy(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    );
    render(
      <ChunkBoundary>
        <Broken />
      </ChunkBoundary>,
    );
    expect(await screen.findByRole('alert')).toHaveAttribute('data-error-card', 'offline');
  });

  it('keeps the entry copy in step with the card table', () => {
    const c = errorCardCopy('stale-app', 'holder');
    expect(c.title).toBe(STATE_COPY.staleApp);
    expect(c.sentence).toBe(STATE_COPY.staleAppLine);
    const o = errorCardCopy('offline', 'console');
    expect(o.title).toBe(STATE_COPY.offline);
    expect(o.sentence).toBe(STATE_COPY.offlineLine);
  });
});
