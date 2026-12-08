import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { DeviceSheet } from './device-sheet.tsx';
import { managedSession } from './test-fixtures.ts';

vi.mock('../customer/customer-sheet-button.tsx', () => ({
  CustomerSheetButton: ({ onSaved }: { onSaved?: () => void }) => (
    <button type="button" onClick={onSaved}>
      Customer screen
    </button>
  ),
}));
vi.mock('../../settings/use-org-time-zone.ts', () => ({ useOrgTimeZone: () => 'UTC' }));

const base = managedSession.devices[0] as ScanningDevice;
const screenDevice = (over: Partial<ScanningDevice> = {}): ScanningDevice => ({
  ...base,
  deviceRole: 'customer',
  type: 'customer',
  view: { type: 'customer' },
  surface: null,
  effectiveSurface: null,
  paired: true,
  revoked: false,
  overrides: {},
  configRevision: 3,
  ...over,
});

// The sheet is modal, so the page behind it is hidden from the accessibility tree: wait on the router itself.
async function renderInRouter(page: ReactNode) {
  const root = createRootRoute({ component: Outlet });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => page });
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  await router.load();
}

function Harness({ first, next }: { first: ScanningDevice; next: ScanningDevice }) {
  const [device, setDevice] = useState(first);
  return (
    <QueryClientProvider client={new QueryClient()}>
      <button type="button" onClick={() => setDevice(next)}>
        Refetch
      </button>
      <DeviceSheet
        device={device}
        session={managedSession}
        canManage
        onClose={() => {}}
        onPair={() => {}}
        onRevoke={() => {}}
        onReplace={() => {}}
        onRestore={() => {}}
      />
    </QueryClientProvider>
  );
}

describe('device sheet customer screen', () => {
  beforeEach(() => installDomShims());

  it('takes the new revision after a screen save, with no changed-elsewhere notice', async () => {
    const first = screenDevice();
    const next = screenDevice({
      configRevision: 4,
      overrides: { display: { arrangement: 'duo' } },
    });
    await renderInRouter(<Harness first={first} next={next} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Customer screen' }));
    fireEvent.click(screen.getByText('Refetch'));
    expect(screen.queryByText('Device settings changed elsewhere.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save device' })).toBeDisabled();
  });

  it('flags a change that did not come from the screen sheet', async () => {
    const first = screenDevice();
    await renderInRouter(<Harness first={first} next={screenDevice({ configRevision: 4 })} />);
    await screen.findByRole('button', { name: 'Customer screen' });
    fireEvent.click(screen.getByText('Refetch'));
    expect(await screen.findByText('Device settings changed elsewhere.')).toBeTruthy();
  });

  it('keeps the notice when the screen save came after a change from elsewhere', async () => {
    const first = screenDevice();
    await renderInRouter(<Harness first={first} next={screenDevice({ configRevision: 4 })} />);
    await screen.findByRole('button', { name: 'Customer screen' });
    fireEvent.click(screen.getByText('Refetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Customer screen' }));
    expect(await screen.findByText('Device settings changed elsewhere.')).toBeTruthy();
  });

  it.each([
    ['a customer screen', { deviceRole: 'customer' as const }, true],
    [
      'a scanner with the customer outside',
      {
        deviceRole: 'scan' as const,
        overrides: { display: { arrangement: 'scanner-customer' as const } },
      },
      true,
    ],
    ['a monitor', { deviceRole: 'monitor' as const, surface: 'operator' as const }, false],
    ['a kiosk with no surface', { deviceRole: 'kiosk' as const, surface: null }, false],
    [
      'a staff scanner on the desk surface',
      { deviceRole: 'scan' as const, surface: 'operator' as const },
      false,
    ],
  ])('the customer button for %s: %s', async (_name, over, shown) => {
    await renderInRouter(<Harness first={screenDevice(over)} next={screenDevice(over)} />);
    await screen.findByText('Refetch');
    expect(screen.queryByRole('button', { name: 'Customer screen' }) !== null).toBe(shown);
  });

  it('hides the open button for a revoked device', async () => {
    const revoked = screenDevice({ revoked: true });
    await renderInRouter(<Harness first={revoked} next={revoked} />);
    await screen.findByText('Refetch');
    expect(screen.queryByRole('button', { name: 'Customer screen' })).toBeNull();
  });
});
