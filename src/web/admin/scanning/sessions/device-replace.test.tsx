import { screen, waitFor, within } from '@testing-library/react';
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
  query: string;
  body: Record<string, unknown> | undefined;
}

function server(over: Partial<ScanningDevice>, pairing?: () => Response, taken = 0) {
  let takenLeft = taken;
  const session = structuredClone(managedSession);
  const device = session.devices[0] as ScanningDevice;
  Object.assign(device, { signIn: 'paired', name: 'Front door', ...over });
  const calls: Call[] = [];
  const note = (url: URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET')
      calls.push({
        method,
        path: url.pathname,
        query: url.search,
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
      if (takenLeft > 0) {
        takenLeft -= 1;
        return problem(409, 'SCANNER_NAME_TAKEN', 'Name taken');
      }
      return json({ ...device, id: 'n1', name: 'Front door (new)', paired: false, pairing: null });
    },
    '/api/v1/scanning-sessions/session-1/devices/n1': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(device);
    },
    '/api/v1/scanners/n1/pairing': (url: URL, init?: RequestInit) =>
      note(url, init) === 'GET'
        ? json({ state: 'waiting', device: null })
        : (pairing?.() ?? json(pairingFixture())),
    '/api/v1/scanners/n1/revoke': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(scannerFixture({ id: 'n1', status: 'revoked' }));
    },
    '/api/v1/scanners/device-1/pairing': (url: URL, init?: RequestInit) =>
      note(url, init) === 'GET' ? json({ state: 'waiting', device: null }) : json(pairingFixture()),
  };
  return { calls, handlers };
}

async function open(srv: ReturnType<typeof server>) {
  await renderApp('/admin/scanning/sessions/session-1?deviceId=device-1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: srv.handlers,
  });
  return within(await screen.findByRole('dialog', { name: /^(Configure|Device) /u }));
}

afterEach(() => resetModeForTests());

describe('device sheet Replace and Restore', () => {
  it('offers Replace for a paired device', async () => {
    const sheet = await open(server({}));
    expect(sheet.getByRole('button', { name: 'Replace device' })).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Restore' })).toBeNull();
  });

  it.each([
    ['not paired', { paired: false }],
    ['an admin sign-in', { signIn: 'admin' as const }],
    ['a kiosk', { deviceRole: 'kiosk' as const }],
  ])('hides Replace for %s', async (_n, over) => {
    const sheet = await open(server(over));
    expect(sheet.queryByRole('button', { name: 'Replace device' })).toBeNull();
  });

  it('offers Restore, not Replace, for a removed device', async () => {
    const sheet = await open(server({ revoked: true }));
    expect(sheet.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Replace device' })).toBeNull();
  });

  it('copies the device into its session and mints a code that replaces it', async () => {
    const srv = server({ surface: 'phone', ownership: 'shared', alerts: 'badge' });
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(sheet.getByRole('button', { name: 'Replace device' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Replace Front door' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const create = srv.calls.find((c) => c.path.endsWith('/session-1/devices'));
    expect(create?.method).toBe('POST');
    expect(create?.body).toMatchObject({
      name: 'Front door (new)',
      deviceRole: 'scan',
      surface: 'phone',
    });
    expect(create?.body).not.toHaveProperty('id');
    expect(create?.body).not.toHaveProperty('ownership');
    expect(create?.body).not.toHaveProperty('alerts');
    const staff = srv.calls.find((c) => c.method === 'PATCH' && c.body?.ownership);
    expect(staff?.path).toBe('/api/v1/scanning-sessions/session-1/devices/n1');
    expect(staff?.body).toMatchObject({ ownership: 'shared', alerts: 'badge' });
    const mint = srv.calls.find((c) => c.path === '/api/v1/scanners/n1/pairing');
    expect(mint?.body).toEqual({ replaces: 'device-1' });
  });

  it('retries the copy under a numbered name when the name is taken', async () => {
    const srv = server({}, undefined, 1);
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(sheet.getByRole('button', { name: 'Replace device' }));
    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const names = srv.calls
      .filter((c) => c.path.endsWith('/session-1/devices'))
      .map((c) => c.body?.name);
    expect(names).toEqual(['Front door (new)', 'Front door (new) 2']);
  });

  it('sends one request on a double click', async () => {
    const srv = server({});
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(sheet.getByRole('button', { name: 'Replace device' }));
    await user.dblClick(await screen.findByRole('button', { name: 'Replace' }));
    await screen.findByText('K7QH2');
    expect(srv.calls.filter((c) => c.path.endsWith('/session-1/devices'))).toHaveLength(1);
  });

  it('falls back to Restore when the device turns out to be removed', async () => {
    const srv = server({}, () => problem(404, 'SCANNER_NOT_FOUND', 'Scanner not found'));
    const sheet = await open(srv);
    const user = userEvent.setup();
    await user.click(sheet.getByRole('button', { name: 'Replace device' }));
    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Restore Front door' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(srv.calls.some((c) => c.path === '/api/v1/scanners/n1/revoke')).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const restore = srv.calls.find((c) => c.path === '/api/v1/scanners/device-1/pairing');
    expect(restore?.query).toBe('?restore=true');
  });

  it('restores a removed device with restore=true', async () => {
    const srv = server({ revoked: true });
    const sheet = await open(srv);
    await userEvent.setup().click(sheet.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const mint = srv.calls.find((c) => c.path === '/api/v1/scanners/device-1/pairing');
    expect(mint?.query).toBe('?restore=true');
  });
});
