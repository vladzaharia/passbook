import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

const NOW = managedSession.createdAt;

function twoDevices(extra: Record<string, unknown> = {}) {
  const session = structuredClone(managedSession);
  const first = session.devices[0];
  if (!first) throw new Error('Missing fixture device.');
  session.devices = [
    { ...first, ...extra },
    { ...first, id: 'device-2', name: 'Door tablet' },
  ];
  return session;
}

const result = (device: object, over: Record<string, unknown>) => ({
  ...device,
  typeStatus: null,
  resolved: { type: 'kiosk', shows: 'kiosk', reason: null },
  warnings: [],
  refusal: null,
  ...over,
});

const open = async (
  session: ReturnType<typeof twoDevices>,
  handlers: Record<string, (url: string, init?: RequestInit) => Response> = {},
) =>
  renderApp('/admin/scanning/sessions/session-1', {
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

describe('type status on a device card', () => {
  it('shows Pending, Failed and the refused offline scans', async () => {
    const session = twoDevices({
      typeStatus: {
        state: 'failed',
        requestedAt: NOW,
        appliedAt: null,
        reason: 'error',
        refusedOffline: 2,
      },
    });
    const second = session.devices[1];
    if (second) {
      second.typeStatus = {
        state: 'pending',
        requestedAt: NOW,
        appliedAt: null,
        reason: null,
        refusedOffline: 0,
      };
    }
    await open(session);
    const rows = await screen.findAllByTestId('device-type-status');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText('2 offline scans refused')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText('Pending')).toBeInTheDocument();
  });
});

describe('change type, one or many', () => {
  it('reviews a dry run, then applies only to the devices that can change', async () => {
    const session = twoDevices();
    const [a, b] = session.devices;
    const calls: { dryRun?: boolean; deviceIds: string[]; type: string }[] = [];
    await open(session, {
      '/api/v1/scanning-sessions/session-1/devices/type': (_url, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push(body);
        if (body.dryRun) {
          return json({
            dryRun: true,
            devices: [
              result(a as object, { refusal: { code: 'KIOSK_SETTINGS_REQUIRED' } }),
              result(b as object, { warnings: [{ code: 'no-camera' }] }),
            ],
          });
        }
        return json({ dryRun: false, devices: [result(b as object, {})] });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Select all' }));
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change type' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change type' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Kiosk/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByText('1 of 2 cannot become Kiosk')).toBeInTheDocument();
    expect(within(dialog).getAllByTestId('type-review-row')).toHaveLength(2);
    expect(within(dialog).getByText('Stays Operator')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change 1 device' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toMatchObject({ dryRun: true, type: 'kiosk' });
    expect(calls[1]?.deviceIds).toEqual(['device-2']);
    expect(calls[1]?.dryRun).toBeUndefined();
  });

  it('marks a plan-locked type Included from its plan', async () => {
    const session = twoDevices();
    for (const d of session.devices) {
      d.allowedTypes = [
        { type: 'kiosk', allowed: false, reason: 'plan', key: 'scanning.selfCheckIn' },
      ] as typeof d.allowedTypes;
    }
    await open(session);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select Admin phone' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Change type' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change type' });
    expect(
      within(dialog).getByRole('button', { name: /Kiosk.*Included from/ }),
    ).toBeInTheDocument();
  });
});
