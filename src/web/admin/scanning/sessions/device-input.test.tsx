import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SCREEN_NETWORK_UNREADABLE } from '@/shared/copy/scan-device-types.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

async function open(
  role: 'scan' | 'customer',
  onSave: (body: { input?: string }) => void,
  onNetwork: (body: { cidrs: string[]; previous?: string[] | null }) => unknown = () => {},
  screenNetwork: string[] | null = ['203.0.113.0/24'],
  onDevice: (d: { screenNetwork?: string[] | null }) => void = () => {},
) {
  const session = structuredClone(managedSession);
  const device = session.devices[0];
  if (!device) throw new Error('Missing fixture device.');
  if (role === 'customer') {
    device.deviceRole = 'customer';
    device.surface = null;
    device.effectiveSurface = null;
    device.screenNetwork = screenNetwork;
  }
  onDevice(device);
  await renderApp('/admin/scanning/sessions/session-1?deviceId=device-1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scan-setups': () => json({ items: [], nextCursor: null }),
      '/api/v1/templates/eligible': () => json({ items: [], nextCursor: null }),
      '/api/v1/scan-events': () => json({ items: [], nextCursor: null }),
      '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
      '/api/v1/scanning-sessions/session-1': () => json(session),
      '/api/v1/scanning-sessions/session-1/devices/device-1/network': (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const out = onNetwork(body);
        return out instanceof Response ? out : json(body);
      },
      '/api/v1/scanning-sessions/session-1/devices/device-1': (_url, init) => {
        const body = JSON.parse(String(init?.body));
        onSave(body);
        return json({ ...device, ...body, updatedAt: session.updatedAt + 1 });
      },
    },
  });
  return screen.findByRole('dialog', { name: /^(Configure|Device) /u });
}

describe('device Input', () => {
  it('shows Automatic, then saves Touch beside the layout', async () => {
    let saved: { input?: string } | undefined;
    const dialog = await open('scan', (body) => {
      saved = body;
    });
    const control = within(dialog).getByRole('combobox', { name: 'Input' });
    expect(control).toHaveTextContent('Automatic');
    await userEvent.click(control);
    expect(screen.getByRole('option', { name: 'Keyboard' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Touch' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save device' }));
    await waitFor(() => expect(saved?.input).toBe('touch'));
  });

  it('is hidden on a screen, like the layout', async () => {
    const dialog = await open('customer', () => {});
    expect(within(dialog).queryByText('Device layout')).toBeNull();
    expect(within(dialog).queryByRole('combobox', { name: 'Input' })).toBeNull();
  });

  it('saves the allowed networks of a screen', async () => {
    let saved: { cidrs: string[] } | undefined;
    const dialog = await open(
      'customer',
      () => {},
      (body) => {
        saved = body;
      },
    );
    const field = within(dialog).getByRole('textbox', { name: 'Allowed networks' });
    expect(field).toHaveValue('203.0.113.0/24');
    await userEvent.clear(field);
    await userEvent.type(field, '198.51.100.0/24, 2001:db8::/32');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save networks' }));
    await waitFor(() => expect(saved?.cidrs).toEqual(['198.51.100.0/24', '2001:db8::/32']));
  });

  it('saves on Enter in the field without submitting the device form', async () => {
    let device = 0;
    let saved: { cidrs: string[] } | undefined;
    const dialog = await open(
      'customer',
      () => {
        device += 1;
      },
      (body) => {
        saved = body;
      },
    );
    const field = within(dialog).getByRole('textbox', { name: 'Allowed networks' });
    await userEvent.clear(field);
    await userEvent.type(field, '198.51.100.0/24{Enter}');
    await waitFor(() => expect(saved?.cidrs).toEqual(['198.51.100.0/24']));
    expect(device).toBe(0);
  });

  it('shows an unreadable list and lets an empty list be saved', async () => {
    let saved: { cidrs: string[] } | undefined;
    const dialog = await open(
      'customer',
      () => {},
      (body) => {
        saved = body;
      },
      null,
    );
    expect(within(dialog).getByText(SCREEN_NETWORK_UNREADABLE)).toBeInTheDocument();
    const button = within(dialog).getByRole('button', { name: 'Save networks' });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(saved?.cidrs).toEqual([]));
  });

  it('reloads the stored list after a conflict so the next save succeeds', async () => {
    let device: { screenNetwork?: string[] | null } | undefined;
    const bodies: { cidrs: string[]; previous?: string[] | null }[] = [];
    const dialog = await open(
      'customer',
      () => {},
      (body) => {
        bodies.push(body);
        if (bodies.length > 1) return undefined;
        if (device) device.screenNetwork = ['198.51.100.0/24'];
        return problem(
          409,
          'SCANNING_DEVICE_CHANGED',
          'This device changed. Reload its settings and try again.',
        );
      },
      ['203.0.113.0/24'],
      (d) => {
        device = d;
      },
    );
    const field = within(dialog).getByRole('textbox', { name: 'Allowed networks' });
    await userEvent.clear(field);
    await userEvent.type(field, '192.0.2.0/24');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save networks' }));
    expect(await within(dialog).findByText(/This device changed/)).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveValue('198.51.100.0/24'));
    await userEvent.clear(field);
    await userEvent.type(field, '192.0.2.0/24');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save networks' }));
    await waitFor(() =>
      expect(bodies[1]).toEqual({ cidrs: ['192.0.2.0/24'], previous: ['198.51.100.0/24'] }),
    );
  });

  it('sends null as the loaded list when the stored one is unreadable', async () => {
    const bodies: { previous?: string[] | null }[] = [];
    const dialog = await open(
      'customer',
      () => {},
      (body) => {
        bodies.push(body);
      },
      null,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save networks' }));
    await waitFor(() => expect(bodies[0]?.previous).toBeNull());
  });

  it('has no network field on a scanner', async () => {
    const dialog = await open('scan', () => {});
    expect(within(dialog).queryByRole('textbox', { name: 'Allowed networks' })).toBeNull();
  });
});
