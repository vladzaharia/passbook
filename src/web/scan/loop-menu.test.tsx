import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFixture } from './boot/session.test-support.ts';
import { LoopMenu } from './loop-menu.tsx';
import { initialState } from './machine/initial-state.ts';
import type { ScanRuntime } from './platform/runtime.ts';

const platform = vi.hoisted(() => ({ session: null as object | null }));
const lib = vi.hoisted(() => ({
  endSession: vi.fn(async () => '/login?next=%2Fscan'),
  leaveSignedOut: vi.fn(),
}));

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
    expect(assign).toHaveBeenCalledWith('/auth/oidc/start?next=/admin/scanning');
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
