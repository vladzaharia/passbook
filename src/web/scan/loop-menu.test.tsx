import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFixture } from './boot/session.test-support.ts';
import { resetReaderStore } from './hardware/reader-store.ts';
import { LoopMenu } from './loop-menu.tsx';
import { initialState } from './machine/initial-state.ts';
import type { ScanRuntime } from './platform/runtime.ts';

const platform = vi.hoisted(() => ({ session: null as object | null, grant: false }));
const lib = vi.hoisted(() => ({
  endSession: vi.fn(async () => '/login?next=%2Fscan'),
  leaveSignedOut: vi.fn(),
}));

vi.mock('./boot/use-manage-grant.ts', () => ({ useManageGrant: () => platform.grant }));
vi.mock('./boot/use-platform-session.ts', () => ({ usePlatformSession: () => platform.session }));
vi.mock('../lib/api.ts', async (original) => ({
  ...(await original<object>()),
  sessionCsrfToken: async () => 'csrf',
}));
vi.mock('../lib/session.ts', () => lib);

const assign = vi.fn();
const location = window.location;

beforeEach(() => {
  platform.session = null;
  platform.grant = false;
  Object.defineProperty(window, 'location', { value: { assign }, configurable: true });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  Object.defineProperty(window, 'location', { value: location, configurable: true });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const runtime = {
  webNfc: { status: () => 'idle', arm: vi.fn(), supported: false },
  camera: { hasWide: () => false, start: vi.fn(), choose: vi.fn(), stop: vi.fn() },
  emit: vi.fn(),
  hold: vi.fn(),
} as unknown as ScanRuntime;

function open(session: ReturnType<typeof sessionFixture>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoopMenu
        s={initialState(Date.now())}
        session={session}
        api={{} as never}
        runtime={runtime}
        tags={{ menu: null } as never}
        dispatch={vi.fn()}
        refetch={async () => undefined}
        leave={vi.fn()}
        operator={false}
        duoLayout={false}
        readerUsable={false}
        cameraChoice="back"
        setCameraChoice={vi.fn()}
        setCameraError={vi.fn()}
        showPanel={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return userEvent.click(screen.getByRole('button', { name: 'Menu' }));
}

const manager = () => ({
  ...sessionFixture(),
  principal: 'scanner' as const,
  staff: { role: 'manager' as const },
});

describe('Manage and Polaris ID sign-out in the loop menu', () => {
  it('a Manager PIN without a Polaris ID session signs in on the way to Manage', async () => {
    await open(manager() as never);
    await userEvent.click(screen.getByText('Manage'));
    expect(assign).toHaveBeenCalledWith('/login?next=/admin/scanning');
    expect(screen.queryByText('Sign out of Polaris ID')).toBeNull();
  });

  it('a Manager PIN with a Polaris ID session goes straight to Manage and can sign out', async () => {
    platform.session = { authenticated: true };
    await open(manager() as never);
    expect(screen.getByText('Sign out of Polaris ID')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Manage'));
    expect(assign).toHaveBeenCalledWith('/admin/scanning');
  });

  it('signing out of Polaris ID returns to the scanner, not the sign-in page', async () => {
    platform.session = { authenticated: true };
    await open(manager() as never);
    await userEvent.click(screen.getByText('Sign out of Polaris ID'));
    await waitFor(() => expect(lib.leaveSignedOut).toHaveBeenCalledWith('/scan', '/scan'));
  });
});

describe('Add scanner in the loop menu', () => {
  const workspace = { session: { orgId: 'org-1', id: 'sess-1' } };
  const withWorkspace = (base: object) => ({ ...base, workspace }) as never;

  it('a Manager with a session, a workspace and the grant opens the pairing sheet', async () => {
    platform.session = { authenticated: true };
    platform.grant = true;
    await open(withWorkspace(manager()));
    await userEvent.click(screen.getByText('Add scanner'));
    expect(assign).toHaveBeenCalledWith('/admin/o/org-1/scanning/sessions/sess-1?pair=1');
  });

  it('an admin principal with the grant sees it', async () => {
    platform.grant = true;
    await open(withWorkspace({ ...sessionFixture(), principal: 'admin' }));
    expect(screen.getByText('Add scanner')).toBeInTheDocument();
  });

  it.each([
    ['a Manager without a Polaris ID session', false, true, true],
    ['a Manager without a workspace', true, true, false],
    ['a Manager without scanning:manage', true, false, true],
  ])('is hidden for %s', async (_name, signedIn, grant, hasWorkspace) => {
    platform.session = signedIn ? { authenticated: true } : null;
    platform.grant = grant;
    await open((hasWorkspace ? withWorkspace(manager()) : manager()) as never);
    expect(screen.getByText('Manage')).toBeInTheDocument();
    expect(screen.queryByText('Add scanner')).toBeNull();
  });

  it('is hidden for a door PIN holder', async () => {
    platform.session = { authenticated: true };
    platform.grant = true;
    await open(withWorkspace({ ...manager(), staff: { role: 'door' } }));
    expect(screen.queryByText('Add scanner')).toBeNull();
  });
});

describe('Hardware in the handheld loop menu', () => {
  afterEach(() => resetReaderStore());

  it('is listed with no external reader and opens the hardware panel', async () => {
    await open(manager() as never);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Hardware' }));
    expect(await screen.findByRole('dialog', { name: 'Hardware' })).toBeInTheDocument();
  });
});
