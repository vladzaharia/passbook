import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../lib/test-utils.tsx';
import { RouteOutlet } from './route-outlet.tsx';

function setup() {
  let release: () => void = () => {};
  const chunk = new Promise<void>((resolve) => {
    release = resolve;
  });
  const root = createRootRoute({ component: RouteOutlet });
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    validateSearch: (s: Record<string, unknown>) => ({ q: typeof s.q === 'string' ? s.q : '' }),
    component: () => <h1>Home page</h1>,
  });
  const slow = createRoute({
    getParentRoute: () => root,
    path: '/slow',
    loader: () => chunk,
    component: () => <h1>Slow page</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, slow]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  return { router, release };
}

describe('RouteOutlet', () => {
  it('hides the old page and shows a skeleton from the click until the next page is ready', async () => {
    const { router, release } = setup();
    const old = await screen.findByRole('heading', { name: 'Home page' });
    expect(old.closest('[inert]')).toBeNull();

    await act(async () => {
      void router.navigate({ to: '/slow' } as never);
    });
    // The path has changed and the loader has not resolved: no visible old page, a skeleton instead.
    await waitFor(() => expect(old.closest('[inert]')).not.toBeNull());
    expect(document.querySelector('[data-loading]')).not.toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    await act(async () => release());
    expect(await screen.findByRole('heading', { name: 'Slow page' })).toBeVisible();
    expect(document.querySelector('[data-loading]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Slow page' }).closest('[inert]')).toBeNull();
  });

  it('keeps the page for a search-only change', async () => {
    const { router } = setup();
    const page = await screen.findByRole('heading', { name: 'Home page' });
    await act(async () => {
      void router.navigate({ to: '/', search: { q: 'x' } });
    });
    expect(page.closest('[inert]')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
