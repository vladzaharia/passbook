import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

const empty = () => json({ items: [], nextCursor: null });

async function open(role: 'scan' | 'customer', onSave: (body: Record<string, unknown>) => void) {
  const session = structuredClone(managedSession);
  const device = session.devices[0];
  if (!device) throw new Error('Missing fixture device.');
  if (role === 'customer') {
    device.deviceRole = 'customer';
    device.surface = null;
    device.effectiveSurface = null;
  }
  await renderApp('/admin/scanning/sessions/session-1?deviceId=device-1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scan-setups': empty,
      '/api/v1/templates/eligible': empty,
      '/api/v1/scan-events': empty,
      '/api/v1/scan-help': empty,
      '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
      '/api/v1/scanning-sessions/session-1': () => json(session),
      '/api/v1/scanning-sessions/session-1/devices/device-1': (_url, init) => {
        const body = JSON.parse(String(init?.body));
        onSave(body);
        return json({ ...device, ...body, updatedAt: session.updatedAt + 1 });
      },
    },
  });
  return screen.findByRole('dialog', { name: /^(Configure|Device) /u });
}

describe('device Look up override', () => {
  it('follows the session, then saves Starts in Look up', async () => {
    let saved: { overrides?: { identify?: string } } | undefined;
    const dialog = await open('scan', (body) => {
      saved = body as typeof saved;
    });
    const control = within(dialog).getByRole('combobox', { name: 'Look up' });
    await userEvent.click(control);
    expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toEqual([
      expect.stringMatching(/^Session: /u),
      'Off',
      'Allowed',
      'Starts in Look up',
    ]);
    await userEvent.click(screen.getByRole('option', { name: 'Starts in Look up' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save device' }));
    await waitFor(() => expect(JSON.stringify(saved)).toContain('"identify":"default"'));
  });

  it('is absent on a customer screen', async () => {
    const dialog = await open('customer', () => {});
    expect(within(dialog).queryByRole('combobox', { name: 'Look up' })).toBeNull();
  });
});
