import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { kioskDevice, kioskSession, kioskStatus } from './test-fixtures.ts';

const api = '/api/v1/scanning-sessions/session-1';

function list(device: Parameters<typeof kioskDevice>[0], screenName: 'home' | 'paused' | 'closed') {
  return renderApp('/admin/o/o1/scanning/sessions/session-1', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
    selectedOrg: 'o1',
    handlers: {
      [api]: () => json(kioskSession(kioskDevice(device))),
      [`${api}/devices/kiosk-1/kiosk-status`]: () => json(kioskStatus({ screen: screenName })),
    },
  });
}

describe('kiosk in the session device list', () => {
  it('shows kind, Online and battery, and links to the page', async () => {
    await list({}, 'home');
    expect(await screen.findByText('Front kiosk')).toBeInTheDocument();
    expect(screen.getByText('Kiosk')).toBeInTheDocument();
    expect(await screen.findByText('Online')).toBeInTheDocument();
    expect(await screen.findByText('72%, charging')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage kiosk' })).toHaveAttribute(
      'href',
      '/admin/o/o1/scanning/sessions/session-1/devices/kiosk-1',
    );
  });
  it.each([
    [{ online: true }, 'paused', 'Paused'],
    [{ online: true }, 'closed', 'Closed'],
    [{ online: false }, 'home', 'Offline'],
  ] as const)('reads %j with %s as %s', async (device, screenName, label) => {
    await list(device, screenName);
    const card = await screen.findByTestId('session-device');
    expect(await within(card).findByText(label)).toBeInTheDocument();
  });
  it('reads Needs pairing without asking for status', async () => {
    await list({ paired: false, online: false }, 'home');
    expect(await screen.findByText('Needs pairing')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
  });
});
