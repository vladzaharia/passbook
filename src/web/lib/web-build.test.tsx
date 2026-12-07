import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient, observeWrites } from './api.ts';
import {
  noteWebBuild,
  resetWebBuild,
  showStaleOnNavigation,
  useStaleShown,
  watchStaleNavigation,
} from './web-build.ts';

const page = 'aaaaaaaaaaaa';
const other = 'bbbbbbbbbbbb';
const withId = (id?: string) => new Headers(id ? { 'x-passbook-web': id } : {});

beforeEach(() => {
  document.head.innerHTML = `<meta name="passbook-web" content="${page}">`;
  resetWebBuild();
});
afterEach(() => {
  observeWrites(() => {});
  resetWebBuild();
});

describe('noting a build', () => {
  it('ignores a missing id on either side and an equal id', () => {
    const { result } = renderHook(useStaleShown);
    noteWebBuild(withId(), page);
    noteWebBuild(withId(other), '');
    noteWebBuild(withId(page), page);
    act(showStaleOnNavigation);
    expect(result.current).toBe(false);
  });

  it('shows only once a navigation begins after a different id', () => {
    const { result } = renderHook(useStaleShown);
    noteWebBuild(withId(other), page);
    expect(result.current).toBe(false);
    act(showStaleOnNavigation);
    expect(result.current).toBe(true);
  });

  it('stays stale when a later response has no id or the old one', () => {
    const { result } = renderHook(useStaleShown);
    noteWebBuild(withId(other), page);
    noteWebBuild(withId(), page);
    noteWebBuild(withId(page), page);
    act(showStaleOnNavigation);
    expect(result.current).toBe(true);
  });
});

function client(status: number) {
  return createApiClient({
    getCsrfToken: async () => undefined,
    fetch: (async () =>
      new Response('{}', {
        status,
        headers: { 'content-type': 'application/json', 'x-passbook-web': other },
      })) as unknown as typeof fetch,
  });
}

describe('which requests note it', () => {
  it('notes a successful write, not a read and not a failed write', async () => {
    observeWrites((h) => noteWebBuild(h));
    const { result } = renderHook(useStaleShown);
    await client(200).get('/api/v1/x', z.object({}));
    await client(500)
      .post('/api/v1/x', z.object({}), {})
      .catch(() => undefined);
    act(showStaleOnNavigation);
    expect(result.current).toBe(false);
    await client(200).post('/api/v1/x', z.object({}), {});
    act(showStaleOnNavigation);
    expect(result.current).toBe(true);
  });
});

describe('a throwing observer', () => {
  it('neither fails the write nor escapes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    observeWrites(() => {
      throw new Error('boom');
    });
    await expect(client(200).post('/api/v1/x', z.object({}), {})).resolves.toEqual({});
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith('api.write_observer_failed', expect.any(Error));
    warn.mockRestore();
  });
});

describe('offline', () => {
  it('shows nothing while the browser is offline', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { result } = renderHook(useStaleShown);
    noteWebBuild(withId(other), page);
    act(showStaleOnNavigation);
    expect(result.current).toBe(false);
    online.mockReturnValue(true);
    act(showStaleOnNavigation);
    expect(result.current).toBe(true);
    online.mockRestore();
  });
});

describe('navigation', () => {
  it('a preload shows nothing; a navigation to another path does', async () => {
    const root = createRootRoute();
    const a = createRoute({ getParentRoute: () => root, path: '/' });
    const b = createRoute({ getParentRoute: () => root, path: '/b' });
    const router = createRouter({
      routeTree: root.addChildren([a, b]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    watchStaleNavigation(router);
    await router.load();
    const { result } = renderHook(useStaleShown);
    noteWebBuild(withId(other), page);
    // The test router's '/b' is not in the app's registered route tree.
    await router.preloadRoute({ to: '/b' } as never);
    expect(result.current).toBe(false);
    await act(() => router.navigate({ to: '/b' } as never));
    expect(result.current).toBe(true);
  });
});
