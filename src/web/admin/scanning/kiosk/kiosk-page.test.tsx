import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { kioskDevice, kioskSession, kioskStatus } from './test-fixtures.ts';

const PATH = '/admin/o/o1/scanning/sessions/session-1/devices/kiosk-1';
const api = '/api/v1/scanning-sessions/session-1';

function setup(opts: {
  screen?: NonNullable<Parameters<typeof kioskStatus>[0]>['screen'];
  device?: Parameters<typeof kioskDevice>[0];
  capabilities?: string[];
  entitled?: boolean;
  calls?: string[];
}) {
  const calls = opts.calls ?? [];
  const member = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
  const memberships = [
    opts.capabilities
      ? { ...member, capabilities: opts.capabilities as typeof member.capabilities }
      : member,
  ];
  return renderApp(PATH, {
    session: 'admin',
    memberships,
    selectedOrg: 'o1',
    handlers: {
      [api]: () => json(kioskSession(kioskDevice(opts.device))),
      [`${api}/devices/kiosk-1/kiosk-status`]: () => {
        calls.push('status');
        return json(kioskStatus({ screen: opts.screen ?? 'home' }));
      },
      [`${api}/devices/kiosk-1/pause`]: (_u: URL, init?: RequestInit) => {
        calls.push(`POST ${init?.method}`);
        return json({ scannerId: 'kiosk-1', paused: true, at: 1 });
      },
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

describe('kiosk page', () => {
  it('shows the chip, battery, counts and the mirror for an online kiosk', async () => {
    await setup({ screen: 'choose' });
    expect(await screen.findByRole('heading', { name: 'Front kiosk' })).toBeInTheDocument();
    expect(await screen.findByText('Choosing')).toBeInTheDocument();
    expect(screen.getAllByText('Online').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/72%, charging/).length).toBeGreaterThan(0);
    expect(screen.getByText('Find me')).toBeInTheDocument();
  });

  it('reads Paused and offers Resume', async () => {
    await setup({ screen: 'paused' });
    expect((await screen.findAllByText('Paused')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeEnabled();
  });

  it('reads Needs pairing and disables the actions', async () => {
    await setup({ device: { paired: false, online: false } });
    expect((await screen.findAllByText('Needs pairing')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
  });

  it('asks before pausing, then posts', async () => {
    const calls: string[] = [];
    await setup({ calls });
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(calls).toContain('POST POST'));
  });

  it('is read-only without scanning:manage', async () => {
    await setup({ capabilities: ['scanning:read'] });
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });

  it('lets a manager edit the settings', async () => {
    await setup({});
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('switch', { name: 'Pass' })).toBeChecked();
  });

  it('shows Included from when the plan lacks self check-in', async () => {
    await setup({ entitled: false });
    expect(await screen.findByText(/Included from/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });
});
