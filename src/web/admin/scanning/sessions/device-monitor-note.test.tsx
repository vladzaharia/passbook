import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SCAN_MONITOR_NO_LOCK_NOTE, SCAN_MONITOR_STAFF_NOTE } from '@/shared/copy/scan-setup.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

async function open(screenNetwork: string[] | null) {
  const session = structuredClone(managedSession);
  const device = session.devices[0];
  if (!device) throw new Error('Missing fixture device.');
  device.deviceRole = 'monitor';
  device.screenNetwork = screenNetwork;
  device.overrides = { ...device.overrides, monitorAudience: 'staff' };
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
    },
  });
  return screen.findByRole('dialog', { name: /^(Configure|Device) /u });
}

describe('monitor Staff note', () => {
  it('adds the initials sentence while there is no network lock', async () => {
    const dialog = await open([]);
    expect(
      within(dialog).getByText(new RegExp(SCAN_MONITOR_NO_LOCK_NOTE, 'u')),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(SCAN_MONITOR_STAFF_NOTE, 'u'))).toBeInTheDocument();
  });

  it.each([[['203.0.113.0/24']], [null]])(
    'keeps only the always-true line for %j',
    async (list) => {
      const dialog = await open(list);
      expect(within(dialog).getByText(SCAN_MONITOR_STAFF_NOTE)).toBeInTheDocument();
      expect(within(dialog).queryByText(new RegExp(SCAN_MONITOR_NO_LOCK_NOTE, 'u'))).toBeNull();
    },
  );
});
