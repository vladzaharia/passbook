import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { CUSTOMER_VIEW, GROUP_TITLES } from './fixtures.ts';
import { SettingsSheet, type SettingsSheetProps } from './settings-sheet.tsx';

export const noop = () => {};

/** The sheet's unsaved-changes guard needs a router: this mounts the page at "/", with a way out. */
export async function renderInRouter(page: ReactNode) {
  const root = createRootRoute({ component: Outlet });
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        {page}
        <Link to={'/other' as never}>Leave</Link>
      </>
    ),
  });
  const other = createRoute({
    getParentRoute: () => root,
    path: '/other',
    component: () => <h1>Other</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, other]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  const result = render(<RouterProvider router={router} />);
  await screen.findByRole('link', { name: 'Leave' });
  return { router, ...result };
}

export const sheetProps = (over: Partial<SettingsSheetProps> = {}): SettingsSheetProps => ({
  view: CUSTOMER_VIEW,
  header: <h1>Front counter</h1>,
  titles: GROUP_TITLES,
  renderGroup: (key) => <input aria-label={`field-${key}`} />,
  summary: (key) => `inherited-${key}`,
  gate: () => ({ label: 'Included from Backstage', actionLabel: 'Upgrade' }),
  onOverride: noop,
  onReset: noop,
  dirty: false,
  onSave: noop,
  onDiscard: noop,
  ...over,
});

export const renderSheet = (over: Partial<SettingsSheetProps> = {}) =>
  renderInRouter(<SettingsSheet {...sheetProps(over)} />);
