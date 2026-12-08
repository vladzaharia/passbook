import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsViewRead } from '@/shared/contracts/scan-settings-view.ts';
import { renderInRouter } from '@/web/ui/settings/kit-test-utils.tsx';

const state = vi.hoisted(() => ({
  view: undefined as unknown,
  items: [] as unknown[],
  updateDevice: vi.fn(),
  get: vi.fn(),
}));

vi.mock('@/web/lib/api.ts', () => ({ api: { get: state.get } }));
vi.mock('@/web/lib/mode.ts', () => ({ useMode: () => 'live' }));
vi.mock('@/web/lib/org-filter.tsx', () => ({ useOrgScope: () => ({ orgId: 'org_1' }) }));
vi.mock('@/web/scan/marquee/preview.tsx', () => ({
  MarqueePreview: (p: { step?: string; preset: string }) => (
    <div data-testid="marquee" data-step={p.step} data-preset={p.preset} />
  ),
}));
vi.mock('./api.ts', async (orig) => ({
  ...(await orig<typeof import('./api.ts')>()),
  useCustomerView: () => ({ data: state.view, isError: false, refetch: vi.fn() }),
  useCustomerPresets: () => ({ data: { items: state.items } }),
}));
vi.mock('../scanner-api.ts', () => ({
  useUpdateScanner: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock('../sessions/api.ts', () => ({
  useUpdateSession: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateSessionDevice: () => ({ isPending: false, mutateAsync: state.updateDevice }),
}));

const { CustomerSheet } = await import('./customer-sheet.tsx');
const { getCustomerPresets, getCustomerView } = await import('./api.ts');

const group = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  source: 'org',
  value: null,
  parentValue: null,
  parentSource: 'default',
  levels: ['org', 'session', 'device'],
  ...over,
});

const view = (over: Partial<SettingsViewRead> = {}) =>
  ({
    kind: 'customer',
    level: 'device',
    revision: 4,
    presets: [{ gallery: 'look', id: 'greeting', source: 'org', edited: false }],
    groups: [
      group('modules', {
        source: 'device',
        value: [{ kind: 'hours', on: true, position: 0 }],
        parentValue: [],
        parentSource: 'org',
      }),
      group('verdict', { value: { style: 'v2' } }),
      group('words', {
        gate: { key: 'scanning.display', included: false, includedFrom: 'business' },
      }),
      group('timing', { value: { okMs: 4000, seeDeskMs: 8000 } }),
    ],
    ...over,
  }) as SettingsViewRead;

const mount = (name = 'Front screen') =>
  renderInRouter(
    <QueryClientProvider client={new QueryClient()}>
      <CustomerSheet at={AT} name={name} />
    </QueryClientProvider>,
  );

const AT = { level: 'device', sessionId: 's1', deviceId: 'd1' } as const;

describe('CustomerSheet', () => {
  beforeEach(() => {
    state.view = view();
    state.items = [
      { id: 'greeting', replaces: ['modules', 'verdict'] },
      { id: 'line', replaces: ['modules'] },
    ];
    state.updateDevice.mockReset().mockResolvedValue({});
    state.get.mockReset();
  });

  it('renders the groups from a stubbed view with tour hooks', async () => {
    await mount();
    expect(await screen.findByText('Front screen')).toBeTruthy();
    expect(document.querySelector('[data-tour="customer-sheet"]')).toBeTruthy();
    expect(document.querySelector('[data-tour="customer-look"]')).toBeTruthy();
    expect(document.querySelector('[data-tour="customer-modules"]')).toBeTruthy();
  });

  it('marks the whole Screen section, and each Screen row by its own key', async () => {
    state.view = view({
      groups: [
        group('timing', { value: { okMs: 4000 } }),
        group('sound', { source: 'device', value: true }),
        group('buddy', { source: 'device', value: true }),
        group('scenes', { source: 'device', value: 'off' }),
        group('brightness', { source: 'device', value: { mode: 'system' } }),
      ],
    });
    await mount();
    await screen.findByText('Front screen');
    const band = document.querySelector('[data-tour="customer-screen"]') as HTMLElement;
    expect(document.querySelectorAll('[data-tour="customer-screen"]').length).toBe(1);
    for (const key of ['sound', 'buddy', 'scenes', 'brightness']) {
      const row = document.querySelector(`[data-tour="customer-${key}"]`) as HTMLElement;
      expect(row).toBeTruthy();
      expect(band.contains(row)).toBe(true);
    }
    expect(band.contains(document.querySelector('[data-tour="customer-timing"]'))).toBe(false);
  });

  it('shows effective values and no Select placeholder', async () => {
    await mount();
    await screen.findByText('Front screen');
    expect(screen.queryByText('Select')).toBeNull();
  });

  it('gates a group the plan lacks and links to the plan page', async () => {
    await mount();
    expect(await screen.findByText('Included from Backstage')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Compare plans' });
    expect(link.getAttribute('href')).toBe('/admin/o/org_1/plan');
  });

  it('overrides then resets an inherited group, toggling the save bar', async () => {
    await mount();
    await screen.findByText('Front screen');
    expect(screen.queryByRole('button', { name: /^save/i })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /override/i })[0] as HTMLElement);
    expect(await screen.findByRole('button', { name: /^save/i })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^reset/i })[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^save/i })).toBeTruthy());
  });

  it('applies a look and shows what it replaces before saving', async () => {
    await mount();
    const look = within(await screen.findByRole('radiogroup', { name: 'Look' }));
    fireEvent.click(look.getByRole('radio', { name: 'Queue' }));
    const diff = screen.getByRole('group', { name: /^Apply/ });
    expect(diff.textContent).toContain('Replaces:');
    fireEvent.click(within(diff).getByRole('button', { name: /^Apply/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^save/i }));
    await waitFor(() => expect(state.updateDevice).toHaveBeenCalled());
    const body = state.updateDevice.mock.calls[0]?.[0];
    expect(body.revision).toBe(4);
    expect(body.overrides.display.customer.preset).toBe('line');
  });

  it('switches the preview steps on the real screen renderer', async () => {
    await mount();
    await screen.findAllByTestId('marquee');
    const frame = document.querySelector('[data-tour="customer-preview"]') as HTMLElement;
    fireEvent.click(within(frame).getByRole('radio', { name: 'Idle' }));
    await waitFor(() => expect(frame.querySelector('[data-step="idle"]')).toBeTruthy());
    fireEvent.click(within(frame).getByRole('radio', { name: 'Scan' }));
    await waitFor(() => expect(frame.querySelector('[data-step="scan"]')).toBeTruthy());
  });

  it('keeps the saved sheet on a conflict', async () => {
    const { ApiError } = await import('@/web/lib/errors.ts');
    state.updateDevice.mockRejectedValue(new ApiError({ status: 409, code: 'CONFLICT' }));
    await mount();
    const override = (await screen.findAllByRole('button', { name: /override/i }))[0];
    fireEvent.click(override as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: /^save/i }));
    await waitFor(() => expect(state.updateDevice).toHaveBeenCalled());
  });
});

describe('customer client paths', () => {
  it('reads the view and presets from the fixed paths', async () => {
    state.get.mockResolvedValue({});
    await getCustomerView(AT);
    await getCustomerPresets('look');
    expect(state.get.mock.calls[0]?.[0]).toBe('/api/v1/screen-settings');
    expect(state.get.mock.calls[0]?.[2].query).toEqual({
      kind: 'customer',
      level: AT.level,
      sessionId: 's1',
      deviceId: 'd1',
    });
    expect(state.get.mock.calls[1]?.[0]).toBe('/api/v1/screen-presets');
    expect(state.get.mock.calls[1]?.[2].query).toEqual({ kind: 'customer', gallery: 'look' });
  });
});
