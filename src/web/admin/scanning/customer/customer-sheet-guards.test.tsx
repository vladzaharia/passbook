import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MARQUEE_PRESETS } from '@/shared/contracts/scan-customer-display.ts';
import type { SettingsViewRead } from '@/shared/contracts/scan-settings-view.ts';
import { ApiError } from '@/web/lib/errors.ts';
import { renderInRouter } from '@/web/ui/settings/kit-test-utils.tsx';

const state = vi.hoisted(() => ({
  view: undefined as unknown,
  getView: vi.fn(),
  items: [] as unknown[],
  presetsFail: false,
  updateScanner: vi.fn(),
  updateSession: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock('@/web/lib/mode.ts', () => ({ useMode: () => 'live' }));
vi.mock('@/web/lib/org-filter.tsx', () => ({ useOrgScope: () => ({ orgId: 'org_1' }) }));
vi.mock('@/web/scan/marquee/preview.tsx', () => ({
  MarqueePreview: () => <div data-testid="marquee" />,
}));
vi.mock('./api.ts', async (orig) => ({
  ...(await orig<typeof import('./api.ts')>()),
  useCustomerView: () => ({ data: state.view, isError: false, refetch: state.refetch }),
  useCustomerPresets: () => ({
    data: state.presetsFail ? undefined : { items: state.items },
    isPending: false,
    isError: state.presetsFail,
    error: new Error('down'),
    refetch: vi.fn(),
  }),
  getCustomerView: state.getView,
}));
vi.mock('../scanner-api.ts', () => ({
  useUpdateScanner: () => ({ isPending: false, mutateAsync: state.updateScanner }),
}));
vi.mock('../sessions/api.ts', () => ({
  useUpdateSession: () => ({ isPending: false, mutateAsync: state.updateSession }),
  useUpdateSessionDevice: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

const { CustomerSheet } = await import('./customer-sheet.tsx');

const group = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  source: 'org',
  value: null,
  parentValue: null,
  parentSource: 'default',
  levels: ['org', 'setup', 'session', 'device'],
  ...over,
});
const view = (level: string, revision: number, groups: unknown[]) =>
  ({ kind: 'customer', level, revision, presets: [], groups }) as unknown as SettingsViewRead;

const mount = (at: Parameters<typeof CustomerSheet>[0]['at']) =>
  renderInRouter(
    <QueryClientProvider client={new QueryClient()}>
      <CustomerSheet at={at} name="Front screen" />
    </QueryClientProvider>,
  );

const SETUP = { level: 'setup', deviceId: 'd1' } as const;
const SESSION = { level: 'session', sessionId: 's1' } as const;
const timing = group('timing', { source: 'org', value: { okMs: 4000, seeDeskMs: 8000 } });

describe('CustomerSheet gallery', () => {
  beforeEach(() => {
    state.view = view('device', 1, [timing]);
    state.presetsFail = false;
  });

  it('lists every customer preset the shared list names', async () => {
    state.items = MARQUEE_PRESETS.map((id) => ({ id, replaces: ['modules'] }));
    await mount({ level: 'device', sessionId: 's1', deviceId: 'd1' });
    const look = within(await screen.findByRole('radiogroup', { name: 'Look' }));
    expect(MARQUEE_PRESETS).toHaveLength(9);
    expect(look.getAllByRole('radio')).toHaveLength(9);
  });

  it('shows the empty state, not a client list, while the server has none', async () => {
    state.items = [];
    await mount({ level: 'device', sessionId: 's1', deviceId: 'd1' });
    expect(await screen.findByText('No looks yet')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Look' })).toBeNull();
  });

  it('shows the error state when the presets fail to load', async () => {
    state.items = [];
    state.presetsFail = true;
    await mount({ level: 'device', sessionId: 's1', deviceId: 'd1' });
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Look' })).toBeNull();
  });
});

describe('CustomerSheet stale saves', () => {
  beforeEach(() => {
    state.items = [];
    state.updateScanner.mockReset().mockResolvedValue({});
    state.updateSession.mockReset().mockResolvedValue({});
    state.refetch.mockReset();
  });

  const edit = async () => {
    fireEvent.click(
      (await screen.findAllByRole('button', { name: /override/i }))[0] as HTMLElement,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^save/i }));
  };

  it('sends the setup revision it was read with and does not read the view again', async () => {
    state.view = view('setup', 3, [timing]);
    state.getView.mockClear();
    await mount(SETUP);
    await edit();
    await waitFor(() => expect(state.updateScanner).toHaveBeenCalled());
    expect(state.updateScanner.mock.calls[0]?.[0].revision).toBe(3);
    expect(state.getView).not.toHaveBeenCalled();
  });

  it('shows the changed-elsewhere state when the setup save is refused with 409', async () => {
    state.view = view('setup', 3, [timing]);
    state.updateScanner.mockRejectedValue(
      new ApiError({ status: 409, code: 'SCANNER_CHANGED', title: 'Changed' }),
    );
    await mount(SETUP);
    await edit();
    expect(await screen.findByText(/changed elsewhere/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('sends the read revision on a session save', async () => {
    state.view = view('session', 7, [timing]);
    await mount(SESSION);
    await edit();
    await waitFor(() => expect(state.updateSession).toHaveBeenCalled());
    expect(state.updateSession.mock.calls[0]?.[0].revision).toBe(7);
  });
});

describe('CustomerSheet stale base', () => {
  it('does not write when the row it was read from is older than the view', async () => {
    state.items = [];
    state.presetsFail = false;
    state.view = view('session', 7, [timing]);
    renderInRouter(
      <QueryClientProvider client={new QueryClient()}>
        <CustomerSheet at={SESSION} name="Front screen" revision={6} />
      </QueryClientProvider>,
    );
    fireEvent.click(
      (await screen.findAllByRole('button', { name: /override/i }))[0] as HTMLElement,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^save/i }));
    expect(await screen.findByText(/changed elsewhere/i)).toBeTruthy();
    expect(state.updateSession).not.toHaveBeenCalled();
  });
});

describe('CustomerSheet gated group', () => {
  it('names an add-on when no plan includes the group, and links to the plan page', async () => {
    state.items = [];
    state.presetsFail = false;
    state.view = view('device', 1, [
      group('words', { gate: { key: 'scanning.display', included: false, includedFrom: null } }),
      timing,
    ]);
    await mount({ level: 'device', sessionId: 's1', deviceId: 'd1' });
    expect(await screen.findByText('Add-on')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Compare plans' }).getAttribute('href')).toBe(
      '/admin/o/org_1/plan',
    );
  });
});

describe('CustomerSheet words summary', () => {
  it('shows the words the parent sets, not the default', async () => {
    state.items = [];
    state.view = view('device', 1, [
      group('words', {
        source: 'org',
        value: { in: 'Welcome in' },
        parentValue: { in: 'Welcome in' },
      }),
    ]);
    await mount({ level: 'device', sessionId: 's1', deviceId: 'd1' });
    expect(await screen.findByText(/Welcome in/)).toBeTruthy();
    expect(screen.queryByText(/Default words/)).toBeNull();
  });
});
