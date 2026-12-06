import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { pairingFixture, scannerFixture } from '../test-fixtures.ts';
import { managedSession } from './test-fixtures.ts';

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

function server(paired = false) {
  const session = structuredClone(managedSession);
  const device = session.devices[0] as ScanningDevice;
  Object.assign(device, { signIn: 'paired', name: 'Front door', surface: 'phone' });
  const calls: Call[] = [];
  const note = (url: URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET')
      calls.push({
        method,
        path: url.pathname,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
    return method;
  };
  const list = () => json({ items: [], nextCursor: null });
  const handlers = {
    '/api/v1/scan-setups': list,
    '/api/v1/templates/eligible': list,
    '/api/v1/scan-events': list,
    '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
    '/api/v1/scanning-sessions/session-1': () => json(session),
    '/api/v1/scanning-sessions/session-1/devices': (url: URL, init?: RequestInit) => {
      note(url, init);
      const copy = Boolean(init?.body && JSON.parse(String(init.body)).name);
      return json(
        copy
          ? { ...device, id: 'n1', name: 'Front door (new)', paired: false, pairing: null }
          : { ...device, id: 'p1', name: 'Phone 1', paired: false, pairing: pairingFixture() },
        201,
      );
    },
    '/api/v1/scanning-sessions/session-1/devices/n1': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(device);
    },
    '/api/v1/scanners/n1/pairing': (url: URL, init?: RequestInit) =>
      note(url, init) === 'GET'
        ? json({ state: paired ? 'paired' : 'waiting', device: null })
        : json(pairingFixture()),
    '/api/v1/scanners/p1/pairing': () => json({ state: 'waiting', device: null }),
    '/api/v1/scanners/p1/revoke': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(scannerFixture({ id: 'p1', status: 'revoked' }));
    },
    '/api/v1/scanners/n1/revoke': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(scannerFixture({ id: 'n1', status: 'revoked' }));
    },
  };
  return { calls, handlers };
}

async function open(srv: ReturnType<typeof server>) {
  await renderApp('/admin/scanning/sessions/session-1?pair=1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: srv.handlers,
  });
  return within(await screen.findByRole('dialog', { name: 'Pair devices' }));
}

afterEach(() => {
  cleanup();
  resetModeForTests();
});

describe('Add scanner replacing a device', () => {
  it('copies the picked device and mints a code that replaces it', async () => {
    const srv = server();
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(await sheet.findByRole('combobox', { name: /^Replace device/ }));
    await user.click(await screen.findByRole('option', { name: 'Replace Front door' }));
    await waitFor(() =>
      expect(srv.calls.find((c) => c.path === '/api/v1/scanners/n1/pairing')?.body).toEqual({
        replaces: 'device-1',
      }),
    );
    const create = srv.calls.filter((c) => c.path.endsWith('/session-1/devices'));
    expect(create.at(-1)?.body).toMatchObject({ name: 'Front door (new)', deviceRole: 'scan' });
    // The unused plain code is removed.
    expect(srv.calls.some((c) => c.path === '/api/v1/scanners/p1/revoke')).toBe(true);
  });

  it('names the new device after the old one once it pairs', async () => {
    const srv = server(true);
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(await sheet.findByRole('combobox', { name: /^Replace device/ }));
    await user.click(await screen.findByRole('option', { name: 'Replace Front door' }));
    await waitFor(
      () =>
        expect(
          srv.calls.find((c) => c.method === 'PATCH' && c.path.endsWith('/devices/n1'))?.body,
        ).toEqual({ name: 'Front door' }),
      { timeout: 4000 },
    );
    expect(await sheet.findByText('1 paired')).toBeInTheDocument();
  });

  it('shows no picker when no device can be replaced', async () => {
    const srv = server();
    (srv.handlers['/api/v1/scanning-sessions/session-1'] as () => Response) = () =>
      json({ ...structuredClone(managedSession), devices: [] });
    const sheet = await open(srv);
    await sheet.findByText('0 paired');
    expect(sheet.queryByRole('combobox', { name: /^Replace device/ })).not.toBeInTheDocument();
  });
});

describe('Add scanner picking among devices', () => {
  it('keeps at most one copy and leaves none after A, B, A and Close', async () => {
    const session = structuredClone(managedSession);
    const first = session.devices[0] as ScanningDevice;
    Object.assign(first, { signIn: 'paired', name: 'Front door' });
    session.devices.push({ ...first, id: 'device-2', name: 'Gate 2' });
    const live = new Map<string, string>();
    let made = 0;
    let collisions = 0;
    const list = () => json({ items: [], nextCursor: null });
    const handlers: Record<string, (url: URL, init?: RequestInit) => Response> = {
      '/api/v1/scan-setups': list,
      '/api/v1/templates/eligible': list,
      '/api/v1/scan-events': list,
      '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
      '/api/v1/scanning-sessions/session-1': () => json(session),
      '/api/v1/scanning-sessions/session-1/devices': (_url, init) => {
        const name: string = JSON.parse(String(init?.body)).name ?? 'Phone';
        if ([...live.values()].includes(name)) {
          collisions += 1;
          return problem(409, 'SCANNER_NAME_TAKEN', 'Name taken');
        }
        made += 1;
        live.set(`c${made}`, name);
        return json(
          { ...first, id: `c${made}`, name, paired: false, pairing: pairingFixture() },
          201,
        );
      },
    };
    for (let n = 1; n <= 12; n++) {
      handlers[`/api/v1/scanners/c${n}/pairing`] = (_u, init) =>
        init?.method === 'POST' ? json(pairingFixture()) : json({ state: 'waiting', device: null });
      handlers[`/api/v1/scanners/c${n}/revoke`] = () => {
        live.delete(`c${n}`);
        return json(scannerFixture({ id: `c${n}`, status: 'revoked' }));
      };
    }
    await renderApp('/admin/scanning/sessions/session-1?pair=1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
      selectedOrg: 'o1',
      handlers,
    });
    const sheet = within(await screen.findByRole('dialog', { name: 'Pair devices' }));
    const user = userEvent.setup();
    const choose = async (label: string) => {
      await user.click(await sheet.findByRole('combobox', { name: /^Replace device/ }));
      await user.click(await screen.findByRole('option', { name: label }));
    };
    await choose('Replace Front door');
    await choose('Replace Gate 2');
    await choose('Replace Front door');
    await waitFor(() => expect(live.size).toBe(1));
    expect([...live.values()]).toEqual(['Front door (new)']);
    await user.click(screen.getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement);
    await waitFor(() => expect(live.size).toBe(0));
    expect(collisions).toBe(0);
  });
});
