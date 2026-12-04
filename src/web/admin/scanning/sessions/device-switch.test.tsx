import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

const open = async (handlers: Record<string, (url: string, init?: RequestInit) => Response>) => {
  const session = structuredClone(managedSession);
  const device = session.devices[0];
  if (!device) throw new Error('Missing fixture device.');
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
      ...handlers,
    },
  });
  return { session, device };
};

describe('device sheet layout', () => {
  it('switches Console to Handheld through the type route, never the PATCH', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const { device } = await open({
      '/api/v1/scanning-sessions/session-1/devices/device-1/type': (url, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push({ url, body });
        return json({ ...device0(), type: 'scanner', configRevision: body.revision + 1 });
      },
      '/api/v1/scanning-sessions/session-1/devices/device-1': (url, init) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        return json(device0());
      },
    });
    function device0() {
      return device;
    }
    const dialog = await screen.findByRole('dialog', { name: 'Configure Admin phone' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Handheld/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save device' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(String(calls[0]?.url)).toContain('/devices/device-1/type');
    expect(calls[0]?.body).toMatchObject({ type: 'scanner' });
  });

  it('shows the refusal when the switch is refused', async () => {
    await open({
      '/api/v1/scanning-sessions/session-1/devices/device-1/type': () =>
        json(
          {
            type: 'about:blank',
            title: 'Not included',
            status: 422,
            code: 'DEVICE_TYPE_UNSUPPORTED',
            detail: 'This device is too small for a Console.',
          },
          422,
        ),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Configure Admin phone' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Handheld/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save device' }));
    expect(
      await within(dialog).findByText('This device is too small for a Console.'),
    ).toBeInTheDocument();
  });

  it('keeps the edits and Save when the switch worked and the PATCH failed', async () => {
    let switched = false;
    const current = () => {
      const next = structuredClone(managedSession);
      const first = next.devices[0];
      if (first && switched) {
        first.configRevision = 2;
        first.type = 'scanner';
        first.view = { type: 'scanner' };
        first.surface = 'phone';
      }
      return next;
    };
    const { device } = await open({
      '/api/v1/scanning-sessions/session-1': () => json(current()),
      '/api/v1/scanning-sessions': () => json({ items: [current()], nextCursor: null }),
      '/api/v1/scanning-sessions/session-1/devices/device-1/type': () => {
        switched = true;
        return json({
          ...structuredClone(managedSession.devices[0]),
          type: 'scanner',
          configRevision: 2,
          typeStatus: null,
          resolved: { type: 'scanner', shows: 'scanner', reason: null },
          warnings: [],
          refusal: null,
        });
      },
      '/api/v1/scanning-sessions/session-1/devices/device-1': () =>
        json(
          {
            type: 'about:blank',
            title: 'Bad',
            status: 422,
            code: 'INVALID',
            detail: 'Name taken.',
          },
          422,
        ),
    });
    expect(device.configRevision).toBe(1);
    const dialog = await screen.findByRole('dialog', { name: 'Configure Admin phone' });
    const name = within(dialog).getByLabelText(/Device name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Renamed');
    await userEvent.click(within(dialog).getByRole('button', { name: /Handheld/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save device' }));
    expect(await within(dialog).findAllByText('Name taken.')).toHaveLength(1);
    expect(name).toHaveValue('Renamed');
    expect(within(dialog).getByRole('button', { name: 'Save device' })).toBeEnabled();
  });
});
