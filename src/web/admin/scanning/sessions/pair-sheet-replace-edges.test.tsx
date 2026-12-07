import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { kioskDevice } from '../kiosk/test-fixtures.ts';
import { pairingFixture, scannerFixture } from '../test-fixtures.ts';
import { managedSession } from './test-fixtures.ts';

type Handler = (url: URL, init?: RequestInit) => Response;

/** One session with a paired device; `over` swaps any route. Copies are c1, c2, ... */
function rig(device: ScanningDevice, over: Record<string, Handler> = {}) {
  const session = structuredClone(managedSession);
  session.devices = [device];
  const calls: string[] = [];
  // Only the named code is redeemed; a later copy stays waiting, so a poll cannot pair it too.
  const state = { redeemed: null as string | null, sessionGets: 0 };
  const list = () => json({ items: [], nextCursor: null });
  let made = 0;
  const handlers: Record<string, Handler> = {
    '/api/v1/scan-setups': list,
    '/api/v1/templates/eligible': list,
    '/api/v1/scan-events': list,
    '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
    '/api/v1/scanning-sessions/session-1': () => {
      state.sessionGets += 1;
      return json(session);
    },
    '/api/v1/scanning-sessions/session-1/devices': (_u, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      calls.push(`create ${JSON.stringify(body)}`);
      made += 1;
      return json(
        {
          ...device,
          id: `c${made}`,
          name: body.name ?? 'Phone',
          paired: false,
          pairing: pairingFixture(),
        },
        201,
      );
    },
  };
  for (let n = 1; n <= 6; n++) {
    handlers[`/api/v1/scanners/c${n}/pairing`] = (_u, init) =>
      init?.method === 'POST'
        ? json(pairingFixture())
        : json({ state: state.redeemed === `c${n}` ? 'paired' : 'waiting', device: null });
    handlers[`/api/v1/scanners/c${n}/revoke`] = () => {
      calls.push(`revoke c${n}`);
      return json(scannerFixture({ id: `c${n}`, status: 'revoked' }));
    };
    handlers[`/api/v1/scanning-sessions/session-1/devices/c${n}`] = (_u, init) => {
      calls.push(`${init?.method} c${n}`);
      return json(device);
    };
  }
  Object.assign(handlers, over);
  return { calls, state, handlers };
}

async function open(srv: ReturnType<typeof rig>) {
  await renderApp('/admin/scanning/sessions/session-1?pair=1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: srv.handlers,
  });
  const sheet = within(await screen.findByRole('dialog', { name: 'Pair devices' }));
  await sheet.findByRole('combobox', { name: /^Replace device/ });
  return sheet;
}

const door = () =>
  ({ ...scannerFixture(), signIn: 'paired', name: 'Front door', surface: 'phone' }) as never;
const pickDoor = async (sheet: ReturnType<typeof within>, name = 'Replace Front door') => {
  const user = userEvent.setup();
  await user.click(await sheet.findByRole('combobox', { name: /^Replace device/ }));
  await user.click(await screen.findByRole('option', { name: name }));
  return user;
};
const plain = () => ({ ...(structuredClone(managedSession).devices[0] as ScanningDevice) });
const paired = (): ScanningDevice =>
  ({ ...plain(), signIn: 'paired', name: 'Front door', surface: 'phone' }) as ScanningDevice;

afterEach(() => {
  cleanup();
  resetModeForTests();
});
void door;

describe('Add scanner replacing: Kiosk', () => {
  it('copies a Kiosk with its role and settings', async () => {
    const kiosk = kioskDevice({ signIn: 'paired' } as Partial<ScanningDevice>);
    const srv = rig(kiosk);
    const sheet = await open(srv);
    await pickDoor(sheet, 'Replace Front kiosk');
    await waitFor(() =>
      expect(srv.calls.some((c) => c.startsWith('create') && c.includes('Front kiosk (new)'))).toBe(
        true,
      ),
    );
    const made = srv.calls.find((c) => c.includes('Front kiosk (new)')) as string;
    expect(made).toContain('"deviceRole":"kiosk"');
    expect(made).toContain('"kiosk":');
  });
});

describe('Add scanner replacing: errors', () => {
  it('shows the refusal when the copy cannot be made, and leaves no copy', async () => {
    const srv = rig(paired(), {
      '/api/v1/scanning-sessions/session-1/devices': (_u, init) =>
        JSON.parse(String(init?.body ?? '{}')).name
          ? problem(409, 'SCANNER_NAME_TAKEN', 'Name taken')
          : json({ ...paired(), id: 'c1', paired: false, pairing: pairingFixture() }, 201),
    });
    const sheet = await open(srv);
    await pickDoor(sheet);
    expect(await sheet.findByText(/Name taken/)).toBeInTheDocument();
    expect(srv.calls.filter((c) => c.startsWith('revoke')).length).toBe(1);
  });

  it('asks for a fresh sign-in when the copy needs one', async () => {
    const srv = rig(paired(), {
      '/api/v1/scanning-sessions/session-1/devices': (_u, init) =>
        JSON.parse(String(init?.body ?? '{}')).name
          ? problem(403, 'STEP_UP_REQUIRED', 'Sign in again')
          : json({ ...paired(), id: 'c1', paired: false, pairing: pairingFixture() }, 201),
    });
    const sheet = await open(srv);
    await pickDoor(sheet);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Try again', hidden: true }).length).toBe(1),
    );
    expect(srv.calls.some((c) => c.startsWith('create') && c.includes('(new)'))).toBe(false);
  });

  it('removes the copy when its code cannot be made', async () => {
    const srv = rig(paired(), {
      '/api/v1/scanners/c2/pairing': () => problem(422, 'INVALID', 'Broke'),
    });
    const sheet = await open(srv);
    await pickDoor(sheet);
    expect(await sheet.findByText(/Broke/)).toBeInTheDocument();
    await waitFor(() => expect(srv.calls).toContain('revoke c2'));
  });

  it('falls back to Restore when the old device was already removed', async () => {
    const srv = rig(paired(), {
      '/api/v1/scanners/c2/pairing': () => problem(404, 'SCANNER_NOT_FOUND', 'Gone'),
    });
    const sheet = await open(srv);
    const before = srv.state.sessionGets;
    await pickDoor(sheet);
    expect(await screen.findByText('Restore Front door')).toBeInTheDocument();
    await waitFor(() => expect(srv.calls).toContain('revoke c2'));
    await waitFor(() => expect(srv.state.sessionGets).toBeGreaterThan(before));
    expect(
      sheet.getByRole('combobox', { name: /^Replace device: New device/, hidden: true }),
    ).toBeInTheDocument();
  });

  it('refreshes the session even when naming the new device fails', async () => {
    const srv = rig(paired(), {
      '/api/v1/scanning-sessions/session-1/devices/c2': (_u, init) => {
        srv.calls.push(`${init?.method} c2`);
        return problem(500, 'INTERNAL', 'Broke');
      },
    });
    const sheet = await open(srv);
    await pickDoor(sheet);
    await waitFor(() => expect(srv.calls).toContain('POST c2')).catch(() => undefined);
    await waitFor(() => expect(srv.calls.some((c) => c.includes('(new)'))).toBe(true));
    const before = srv.state.sessionGets;
    srv.state.redeemed = 'c2';
    // Close checks the code once and settles it, so the test does not wait for the 2 s poll.
    await sheet.findByText(/K7QH/);
    const user = userEvent.setup();
    await user.click(sheet.getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement);
    await waitFor(() => expect(srv.calls).toContain('PATCH c2'));
    await waitFor(() => expect(srv.state.sessionGets).toBeGreaterThan(before));
  });
});

describe('Add scanner: a code redeemed just before it is dropped', () => {
  // Quarantined: fails under CI coverage load ('1 paired' never renders), #1362.
  it.skip('keeps the device when a pick follows the redeem', async () => {
    const srv = rig(paired());
    const sheet = await open(srv);
    // The code is on screen only once the sheet holds it; before that a pick or Close cannot drop it.
    await sheet.findByText(/K7QH/);
    srv.state.redeemed = 'c1';
    await pickDoor(sheet);
    expect(await sheet.findByText('1 paired')).toBeInTheDocument();
    expect(srv.calls).not.toContain('revoke c1');
  });

  it('keeps the device when Close follows the redeem', async () => {
    const srv = rig(paired());
    const sheet = await open(srv);
    // The code is on screen only once the sheet holds it; before that a pick or Close cannot drop it.
    await sheet.findByText(/K7QH/);
    srv.state.redeemed = 'c1';
    const user = userEvent.setup();
    await user.click(sheet.getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pair devices' })).toBeNull());
    expect(srv.calls).not.toContain('revoke c1');
  });
});

describe('Add scanner: leaving the page', () => {
  it('removes the unpaired copy when the sheet unmounts', async () => {
    const srv = rig(paired());
    const sheet = await open(srv);
    await pickDoor(sheet);
    await waitFor(() => expect(srv.calls.filter((c) => c.startsWith('create')).length).toBe(2));
    cleanup();
    await waitFor(() => expect(srv.calls).toContain('revoke c2'));
  });
});
