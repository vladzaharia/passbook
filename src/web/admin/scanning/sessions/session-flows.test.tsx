import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { eligibleTemplateFixture, pairingFixture, scannerFixture } from '../test-fixtures.ts';
import { managedSession } from './test-fixtures.ts';
import { reach, reachStep } from './wizard-test-nav.ts';

const northwind = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
const harbor = membershipFixture('o2', { orgName: 'Harbor', orgSlug: 'harbor' });

function setup() {
  let session = structuredClone(managedSession);
  let saved: Record<string, unknown> | undefined;
  let failed = false;
  const handlers = {
    '/api/v1/scan-setups': () => json({ items: [], nextCursor: null }),
    '/api/v1/templates/eligible': () => json({ items: [], nextCursor: null }),
    '/api/v1/scan-events': () => json({ items: [], nextCursor: null }),
    '/api/v1/scanning-sessions': (_url: URL, init?: RequestInit) => {
      if (init?.method !== 'POST') return json({ items: [session], nextCursor: null });
      saved = JSON.parse(String(init.body));
      return json({ ...session, ...saved }, 201);
    },
    '/api/v1/scanning-sessions/session-1': (_url: URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        if (failed) return problem(409, 'SCANNING_SESSION_CHANGED', 'Reload session settings.');
        saved = JSON.parse(String(init.body));
        session = { ...session, ...saved, updatedAt: session.updatedAt + 1 };
      }
      return json(session);
    },
    '/api/v1/scanning-sessions/session-1/devices': (_url: URL, init?: RequestInit) => {
      saved = JSON.parse(String(init?.body));
      return json(
        {
          ...session.devices[0],
          ...saved,
          id: 'new-device',
          signIn: 'paired',
          pairing: pairingFixture(),
        },
        201,
      );
    },
    '/api/v1/scan-setups/new-device': () =>
      json(scannerFixture({ id: 'new-device', status: 'not_paired', pairedAt: null })),
    '/api/v1/scanning-sessions/session-1/devices/device-1': (_url: URL, init?: RequestInit) => {
      saved = JSON.parse(String(init?.body));
      return json({ ...session.devices[0], ...saved, updatedAt: session.updatedAt + 1 });
    },
  };
  return {
    handlers,
    saved: () => saved,
    fail: () => {
      failed = true;
    },
  };
}

describe('session configuration flows', () => {
  it('resumes an ended session from its card menu', async () => {
    const s = setup();
    const ended = { ...managedSession, status: 'ended' as const };
    let saved: Record<string, unknown> | undefined;
    await renderApp('/admin/scanning?orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...s.handlers,
        '/api/v1/scanning-sessions': () => json({ items: [ended], nextCursor: null }),
        '/api/v1/scanning-sessions/session-1': (_url: URL, init?: RequestInit) => {
          if (init?.method === 'PATCH') saved = JSON.parse(String(init.body));
          return json({ ...ended, status: 'active' });
        },
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /more/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Resume session' }));
    await waitFor(() => expect(saved).toMatchObject({ status: 'active' }));
  });

  it('shows an ended session’s devices as stopped, not online', async () => {
    const s = setup();
    await renderApp('/admin/scanning/sessions/session-1?orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...s.handlers,
        '/api/v1/scanning-sessions/session-1': () =>
          json({ ...managedSession, status: 'ended', onlineCount: 1 }),
      },
    });
    const device = await screen.findByTestId('session-device');
    expect(within(device).getByText('Stopped')).toBeInTheDocument();
    expect(within(device).queryByText('Online')).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+ online/)).not.toBeInTheDocument();
    expect(screen.getByText('Ended')).toBeInTheDocument();
  });

  it('duplicates into the page’s organization with no Organization select', async () => {
    const s = setup();
    await renderApp('/admin/scanning/sessions/session-1?orgId=o1', {
      session: 'admin',
      memberships: [northwind, harbor],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Duplicate session' });
    expect(
      within(dialog).queryByRole('combobox', { name: 'Organization' }),
    ).not.toBeInTheDocument();
    expect(await within(dialog).findByRole('textbox', { name: 'Session name' })).toHaveValue(
      'Membership desk copy',
    );
    await user.click(await reach(user, dialog, 'Create session'));
    await waitFor(() =>
      expect(s.saved()).toMatchObject({ orgId: 'o1', name: 'Membership desk copy' }),
    );
  });

  it('uses approved owned and shared releases for session template selection', async () => {
    const s = setup();
    const requests: URL[] = [];
    const { fetchMock } = await renderApp('/admin/scanning?orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...s.handlers,
        '/api/v1/templates/eligible': (url) => {
          requests.push(url);
          if (url.searchParams.get('cursor') === 'next') {
            return json({
              items: [
                eligibleTemplateFixture({
                  templateId: 'shared',
                  templateOrgId: null,
                  origin: 'baked',
                  name: 'Shared approved',
                }),
              ],
              nextCursor: null,
            });
          }
          return json({
            items: [
              eligibleTemplateFixture(),
              eligibleTemplateFixture({
                templateId: 'foreign',
                templateOrgId: 'o2',
                name: 'Foreign release',
              }),
              eligibleTemplateFixture({
                templateId: 'value',
                name: 'Value only',
                supportsCheckIn: false,
              }),
            ],
            nextCursor: 'next',
          });
        },
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New session' }));
    const dialog = screen.getByRole('dialog', { name: 'New session' });
    await user.click(within(dialog).getByRole('switch', { name: 'Any pass type' }));
    expect(
      await within(dialog).findByRole('checkbox', { name: 'Gala ticket' }),
    ).toBeInTheDocument();
    expect(
      await within(dialog).findByRole('checkbox', { name: 'Shared approved' }),
    ).toBeInTheDocument();
    expect(requests[1]?.searchParams.get('cursor')).toBe('next');
    expect(within(dialog).getByRole('checkbox', { name: 'Value only' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Foreign release')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/v1/templates?'))).toBe(
      false,
    );
    expect(Object.fromEntries(requests[0]!.searchParams)).toMatchObject({
      orgId: 'o1',
      mode: 'live',
      provider: 'apple',
    });
  });

  it('shows values on the rail and a banded Review with what happens', async () => {
    const s = setup();
    await renderApp('/admin/scanning?orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New session' }));
    const dialog = screen.getByRole('dialog', { name: 'New session' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Session name' }), 'Evening entry');
    await reachStep(user, dialog, 'Set check-in rules');
    await user.click(within(dialog).getByRole('radio', { name: /^Once per day/ }));
    await reachStep(user, dialog, 'Set the customer screen');
    expect(within(dialog).getByRole('button', { name: /^Passes\s*Evening entry/ })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /^Admission\s*Once per day/ })).toBeVisible();
    await user.click(within(dialog).getByRole('switch', { name: 'Customise the customer screen' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Welcome' }), 'Hello');
    await reachStep(user, dialog, 'Check and create');
    for (const band of ['Passes', 'Admission', 'Access', 'Screen', 'Devices']) {
      expect(within(dialog).getByRole('region', { name: band })).toBeVisible();
    }
    expect(
      within(dialog).getByText('Paired devices switch to it at their next sync.'),
    ).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Edit admission' }));
    expect(
      await within(dialog).findByRole('heading', { name: 'Set check-in rules' }),
    ).toBeVisible();
  });
  it('creates shared admission and input defaults from the session form', async () => {
    const s = setup();
    await renderApp('/admin/scanning?orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New session' }));
    const dialog = screen.getByRole('dialog', { name: 'New session' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Session name' }), 'Evening entry');
    await reachStep(user, dialog, 'Set check-in rules');
    expect(within(dialog).getByText('Staff access')).toBeInTheDocument();
    const staffSignIn = within(dialog).getByRole('switch', { name: 'Require staff sign-in' });
    await user.click(staffSignIn);
    await user.click(within(dialog).getByRole('radio', { name: /^In and out/ }));
    await reachStep(user, dialog, 'Set device defaults');
    await user.click(
      within(dialog).getByRole('combobox', { name: 'On scan, tap or entered code' }),
    );
    await user.click(screen.getByRole('option', { name: 'Review before check-in' }));
    await user.click(await reach(user, dialog, 'Create session'));
    await waitFor(() =>
      expect(s.saved()).toMatchObject({
        name: 'Evening entry',
        orgId: 'o1',
        accepts: null,
        settings: {
          flow: 'choose',
          checkIn: { mode: 'in_out' },
          staffSignIn: true,
          roleWithoutSignIn: 'door',
        },
      }),
    );
  });
  it('keeps a failed settings draft and submits its revision when retrying', async () => {
    const s = setup();
    s.fail();
    await renderApp('/admin/scanning/sessions/session-1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    await user.click(
      (await screen.findAllByRole('button', { name: 'Edit' })).at(-1) as HTMLElement,
    );
    const dialog = screen.getByRole('dialog', { name: 'Session rules' });
    const name = within(dialog).getByRole('textbox', { name: 'Session name' });
    await user.clear(name);
    await user.type(name, 'Updated entry');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Reload session settings.')).toBeInTheDocument();
    expect(name).toHaveValue('Updated entry');
    await user.click(within(dialog).getByRole('button', { name: 'Reload settings' }));
    expect(name).toHaveValue(managedSession.name);
  });
  it('adds a customer display with its own pairing code', async () => {
    const s = setup();
    await renderApp('/admin/scanning/sessions/session-1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add device' }));
    const dialog = screen.getByRole('dialog', { name: 'Add device' });
    expect(within(dialog).getByRole('button', { name: 'Kiosk' })).toBeEnabled();
    await user.click(within(dialog).getByRole('radio', { name: /^Screen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Device name' }), 'Visitor phone');
    await user.click(within(dialog).getByRole('radio', { name: 'Customer screen' }));
    await reach(user, dialog, 'Create pairing code');
    await user.click(within(dialog).getByRole('button', { name: 'Create pairing code' }));
    expect(await screen.findByRole('dialog', { name: 'Pair Visitor phone' })).toBeInTheDocument();
    expect(s.saved()).toMatchObject({ name: 'Visitor phone', deviceRole: 'customer' });
  });
  it('saves a device override without changing the shared admission policy', async () => {
    const s = setup();
    await renderApp('/admin/scanning/sessions/session-1?deviceId=device-1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: s.handlers,
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Configure Admin phone' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Direction' }));
    await user.click(screen.getByRole('option', { name: 'Exit only' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Look up people' }));
    await user.click(screen.getByRole('option', { name: 'Off' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save device' }));
    await waitFor(() =>
      expect(s.saved()).toMatchObject({
        revision: managedSession.devices[0]?.configRevision,
        overrides: { direction: 'out', lookup: false },
      }),
    );
    expect(s.saved()).not.toHaveProperty('settings');
  });
});
