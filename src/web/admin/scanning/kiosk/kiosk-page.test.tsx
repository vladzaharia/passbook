import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { pairingFixture, scannerFixture } from '../test-fixtures.ts';
import { kioskDevice, kioskSession, kioskStatus } from './test-fixtures.ts';

const PATH = '/admin/o/o1/scanning/sessions/session-1/devices/kiosk-1';
const api = '/api/v1/scanning-sessions/session-1';

interface Setup {
  status?: Parameters<typeof kioskStatus>[0];
  device?: Parameters<typeof kioskDevice>[0];
  capabilities?: string[];
  entitled?: boolean;
  calls?: string[];
  bodies?: unknown[];
  statusFails?: () => boolean;
  patchStatus?: number;
  sessionMode?: 'test' | 'live';
  extra?: Record<string, (url: URL, init?: RequestInit) => Response>;
}

function setup(opts: Setup) {
  const calls = opts.calls ?? [];
  const member = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
  const memberships = [
    opts.capabilities
      ? { ...member, capabilities: opts.capabilities as typeof member.capabilities }
      : member,
  ];
  const post = (action: string, paused: boolean) => (_u: URL, init?: RequestInit) => {
    calls.push(`${init?.method} ${action}`);
    return json({ scannerId: 'kiosk-1', paused, at: Date.now() });
  };
  return renderApp(PATH, {
    session: 'admin',
    memberships,
    selectedOrg: 'o1',
    handlers: {
      ...opts.extra,
      [api]: () =>
        json({
          ...kioskSession(kioskDevice(opts.device)),
          mode: opts.sessionMode ?? 'live',
          timeZone: 'America/Chicago',
        }),
      [`${api}/devices/kiosk-1`]: (_u: URL, init?: RequestInit) => {
        calls.push(`${init?.method} device`);
        opts.bodies?.push(JSON.parse(String(init?.body)));
        return opts.patchStatus === 409
          ? json({ code: 'SCANNING_DEVICE_CHANGED', detail: 'Changed.' }, 409)
          : json(kioskDevice(opts.device));
      },
      [`${api}/devices/kiosk-1/kiosk-status`]: () => {
        calls.push('status');
        if (opts.statusFails?.()) return json({ detail: 'down' }, 500);
        return json(kioskStatus({ screen: 'home', ...opts.status }));
      },
      [`${api}/devices/kiosk-1/pause`]: post('pause', true),
      [`${api}/devices/kiosk-1/resume`]: post('resume', false),
      '/api/v1/orgs/o1/entitlements': () =>
        json({
          orgId: 'o1',
          preset: 'stub',
          label: 'Stub',
          items: [
            {
              key: 'scanning.selfCheckIn',
              value: opts.entitled === false ? 0 : 1,
              source: 'preset',
            },
          ],
          usage: {},
        }),
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  resetModeForTests();
});

describe('kiosk page', () => {
  it('shows the chip, battery, counts and the mirror for an online kiosk', async () => {
    await setup({ status: { screen: 'choose' } });
    expect(await screen.findByRole('heading', { name: 'Front kiosk' })).toBeInTheDocument();
    expect(await screen.findByText('Choosing')).toBeInTheDocument();
    expect(screen.getAllByText('Online').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/72%, charging/).length).toBeGreaterThan(0);
    expect(screen.getByText('Find me')).toBeInTheDocument();
    expect(screen.getByText(/Live · no names/)).toBeInTheDocument();
  });

  it('labels Today with the session zone', async () => {
    await setup({});
    expect(await screen.findByText(/^Today · /)).toHaveTextContent(/Chicago|CT/);
  });

  it('reads Paused and offers Resume', async () => {
    await setup({ status: { screen: 'paused' } });
    expect((await screen.findAllByText('Paused')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeEnabled();
  });

  it('shows Paused at once after Pause, before the kiosk reports it', async () => {
    const calls: string[] = [];
    await setup({ calls, status: { at: Date.now() - 1000 } });
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(calls).toContain('POST pause'));
    expect((await screen.findAllByText('Paused')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(calls).toContain('POST resume'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull());
    expect(screen.getAllByText('Online').length).toBeGreaterThan(0);
  });

  it('reads Offline over a stale Paused, with the readings as last reported', async () => {
    await setup({
      device: { online: false },
      status: { screen: 'paused', at: Date.now() - 3_600_000 },
    });
    expect((await screen.findAllByText('Offline')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Paused')).toBeNull();
    const stale = await screen.findAllByText(/72%, charging/);
    expect(stale.some((el) => el.closest('[data-stale]'))).toBe(true);
    expect(screen.queryAllByText(/minutes? ago/)).toHaveLength(0);
    expect(screen.getAllByText(/ago/)).toHaveLength(1);
  });

  it('reads Needs pairing and disables the actions', async () => {
    await setup({ device: { paired: false, online: false } });
    expect((await screen.findAllByText('Needs pairing')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
  });

  it('is read-only without scanning:manage, and sends no write', async () => {
    const calls: string[] = [];
    await setup({ capabilities: ['scanning:read'], calls });
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    expect(calls.filter((c) => c !== 'status')).toEqual([]);
  });

  it('keeps the last data and says Not updating after two failed polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fail = false;
    await setup({ statusFails: () => fail });
    expect(await screen.findByText('Waiting')).toBeInTheDocument();
    fail = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByText('Not updating')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByText('Not updating')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    fail = false;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(screen.queryByText('Not updating')).toBeNull());
  });
});

describe('kiosk page lesson button', () => {
  it('offers Rehearse on a Test Lobby', async () => {
    setup({ sessionMode: 'test' });
    expect(await screen.findByRole('button', { name: 'Rehearse' })).toBeEnabled();
  });

  it('hides Rehearse on a live Lobby', async () => {
    setup({});
    await screen.findByRole('button', { name: 'Pause' });
    expect(screen.queryByRole('button', { name: 'Rehearse' })).toBeNull();
  });

  it('hides Rehearse on a live Lobby while the browser is in Test', async () => {
    setMode('test');
    setup({ sessionMode: 'live' });
    await screen.findByRole('button', { name: 'Pause' });
    expect(screen.queryByRole('button', { name: 'Rehearse' })).toBeNull();
  });
});

describe('kiosk settings dialog', () => {
  it('opens on the stored values and shows walk-in read-only', async () => {
    await setup({});
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('switch', { name: 'Pass' })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Walk-in' })).toBeNull();
  });

  it('sends only what changed, with the revision it opened on', async () => {
    const bodies: unknown[] = [];
    await setup({ bodies });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('switch', { name: 'Code' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0] as { revision: number; kiosk: Record<string, unknown> };
    expect(Object.keys(body.kiosk)).toEqual(['entries']);
    expect(body.revision).toBe(kioskDevice().configRevision);
  });

  it('edits brightness: Auto fields, a sleep window, and sends the whole object', async () => {
    const bodies: unknown[] = [];
    await setup({ bodies });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('radio', { name: 'Auto' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Add hours' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0] as { kiosk: { brightness: { mode: string; sleep: unknown[] } } };
    expect(Object.keys(body.kiosk)).toEqual(['brightness']);
    expect(body.kiosk.brightness.mode).toBe('auto');
    expect(body.kiosk.brightness.sleep).toEqual([
      { days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' },
    ]);
  });

  it('Fixed shows one level; an idle level above ready blocks Save', async () => {
    await setup({});
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'Fixed' }));
    expect(screen.getByLabelText('Level')).toBeInTheDocument();
    expect(screen.queryByLabelText('Idle')).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Auto' }));
    const idle = screen.getByLabelText('Idle');
    await userEvent.clear(idle);
    await userEvent.type(idle, '90');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Idle cannot be brighter than ready.')).toBeInTheDocument();
  });

  it('says so when the device changed elsewhere', async () => {
    await setup({ patchStatus: 409 });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('switch', { name: 'Code' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
  });
});

describe('kiosk page without the plan', () => {
  it('shows Included from, the upgrade, and Pause for the existing kiosk', async () => {
    const calls: string[] = [];
    await setup({ entitled: false, calls });
    expect(await screen.findByText(/Included from/)).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: /Upgrade to|Compare plans/ })[0],
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    // One read can start before the plan answers; there is no poll.
    expect(calls.filter((c) => c === 'status').length).toBeLessThanOrEqual(1);
  });
});

describe('Replace and Restore', () => {
  interface Sent {
    method: string;
    path: string;
    query: string;
    body: Record<string, unknown> | undefined;
  }
  const replaceServer = (opts: { patchFails?: boolean; mintFails?: boolean } = {}) => {
    const sent: Sent[] = [];
    const note = (url: URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET')
        sent.push({
          method,
          path: url.pathname,
          query: url.search,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
      return method;
    };
    const extra = {
      [`${api}/devices`]: (url: URL, init?: RequestInit) => {
        note(url, init);
        return json({
          ...kioskDevice({ id: 'kiosk-new', name: 'Front kiosk (new)', paired: false }),
          pairing: null,
        });
      },
      '/api/v1/scanners/kiosk-new/pairing': (url: URL, init?: RequestInit) =>
        note(url, init) === 'GET'
          ? json({ state: 'waiting', device: null })
          : opts.mintFails
            ? problem(500, 'INTERNAL', 'Failed')
            : json(pairingFixture()),
      '/api/v1/scanners/kiosk-new/revoke': (url: URL, init?: RequestInit) => {
        note(url, init);
        return json(scannerFixture({ id: 'kiosk-new', status: 'revoked' }));
      },
      '/api/v1/scanners/kiosk-1/pairing': (url: URL, init?: RequestInit) =>
        note(url, init) === 'GET'
          ? json({ state: 'waiting', device: null })
          : json(pairingFixture()),
    };
    return { sent, extra };
  };

  it('copies a kiosk with its own settings and no surface, then shows the code', async () => {
    const srv = replaceServer();
    await setup({ extra: srv.extra, device: { signIn: 'paired' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Replace device' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const create = srv.sent.find((c) => c.path === `${api}/devices`);
    expect(create?.body).toMatchObject({
      name: 'Front kiosk (new)',
      deviceRole: 'kiosk',
      kiosk: { kioskExitRole: 'desk', direction: 'both' },
    });
    expect(create?.body).not.toHaveProperty('surface');
    const mint = srv.sent.find((c) => c.path === '/api/v1/scanners/kiosk-new/pairing');
    expect(mint?.body).toEqual({ replaces: 'kiosk-1' });
  });

  it('removes the new kiosk when the pairing code cannot be made', async () => {
    const srv = replaceServer({ mintFails: true });
    await setup({ extra: srv.extra, device: { signIn: 'paired' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Replace device' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    await waitFor(() =>
      expect(srv.sent.some((c) => c.path === '/api/v1/scanners/kiosk-new/revoke')).toBe(true),
    );
  });

  it('restores a removed kiosk with restore=true', async () => {
    const srv = replaceServer();
    await setup({ extra: srv.extra, device: { signIn: 'paired', revoked: true } });
    expect(screen.queryByRole('button', { name: 'Replace device' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const mint = srv.sent.find((c) => c.path === '/api/v1/scanners/kiosk-1/pairing');
    expect(mint?.query).toBe('?restore=true');
  });

  it('hides both without scanning:manage', async () => {
    await setup({ capabilities: ['scanning:read'], device: { signIn: 'paired' } });
    await screen.findByRole('heading', { name: 'Front kiosk' });
    expect(screen.queryByRole('button', { name: 'Replace device' })).toBeNull();
  });
});
