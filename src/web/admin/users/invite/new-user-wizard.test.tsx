import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';

const user = {
  id: 'u2',
  name: 'Ada Lovelace',
  primaryEmail: 'ada@example.com',
  status: 'active',
  lastRoles: ['user'],
  createdAt: 1,
  lastLoginAt: 1,
  passCount: 0,
  signInMethods: ['oidc'],
};
const created = {
  id: 'i1',
  email: 'new@example.com',
  name: null,
  groups: [],
  developer: true,
  support: false,
  personal: true,
  org: null,
  state: 'pending',
  createdAt: 1,
  expiresAt: 2,
  acceptedAt: null,
  revokedAt: null,
  createdBy: { kind: 'user', id: 'u1', name: null },
};
const status = (connected: boolean, mode = 'live') => ({
  connected,
  mode,
  frozen: false,
  keyExpiresAt: null,
  problems: [],
  budget: {},
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
});
const handlers = (connected: boolean, extra: Record<string, unknown> = {}, mode = 'live') => ({
  session: 'admin' as const,
  handlers: {
    '/api/v1/users': () => json({ items: [user], nextCursor: null }),
    '/api/v1/platform/idp': () =>
      connected ? json(status(true, mode)) : problem(503, 'IDP_UNAVAILABLE', 'Not connected.'),
    '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
    '/api/v1/platform/entitlement-presets': () => json({ presets: [] }),
    ...extra,
  } as never,
});

async function open() {
  const ui = userEvent.setup();
  await ui.click(await screen.findByRole('button', { name: 'New user' }));
  const dialog = await screen.findByRole('dialog', { name: 'New user' });
  return { ui, dialog };
}
const next = (ui: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  ui.click(within(dialog).getByRole('button', { name: 'Next' }));

describe('New user wizard', () => {
  it('is hidden while the binding is absent', async () => {
    await renderApp('/admin/users', handlers(false));
    expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New user' })).toBeNull();
  });

  it('sends developer access with a personal org and shows the link once', async () => {
    const bodies: unknown[] = [];
    const keys: (string | null)[] = [];
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': (_u: URL, init?: RequestInit) => {
          bodies.push(JSON.parse(String(init?.body)));
          keys.push(new Headers(init?.headers).get('Idempotency-Key'));
          return json({ ...created, link: 'https://wallet.test/invite#p_secret' }, 201);
        },
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await ui.type(within(dialog).getByLabelText('Name'), 'New Person');
    await next(ui, dialog);
    expect(within(dialog).getByRole('switch', { name: 'Personal org' })).toBeDisabled();
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    expect(within(dialog).getByRole('switch', { name: 'Personal org' })).toBeChecked();
    await next(ui, dialog);
    await next(ui, dialog);
    expect((await within(dialog).findAllByText('Developer, Personal org')).length).toBeGreaterThan(
      0,
    );
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        name: 'New Person',
        groups: [],
        developer: true,
        support: false,
        personal: true,
      },
    ]);
    expect(keys[0]).toBeTruthy();
  });

  it('needs access or an organization before Review', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    await next(ui, dialog);
    expect(
      (await within(dialog).findAllByText('Choose access or an organization.')).length,
    ).toBeGreaterThan(0);
  });

  it('returns to Organization with the slug marked when it is taken', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(409, 'PROVISION_SLUG_TAKEN', 'Slug taken.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.type(within(dialog).getByLabelText(/Name/), 'Rain City Fit');
    expect(within(dialog).getByLabelText(/Slug/)).toHaveValue('rain-city-fit');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(dialog).findByText('That slug is taken. Choose another.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Slug/)).toBeInvalid();
  });

  it('blocks Send in dry run', async () => {
    await renderApp('/admin/users', handlers(true, {}, 'dry_run'));
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Send invitation' })).toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    );
    expect(within(dialog).getAllByText('Polaris ID is in dry run.').length).toBeGreaterThan(0);
  });

  it('blocks Support alone on the Organization step', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Support' }));
    await next(ui, dialog);
    await next(ui, dialog);
    expect(
      (await within(dialog).findAllByText('Support needs developer access or an organization.'))
        .length,
    ).toBeGreaterThan(0);
    expect(within(dialog).queryByRole('button', { name: 'Send invitation' })).toBeNull();
  });

  it.each([
    ['PROVISION_SUPPORT_ALONE', 422, 'Support needs developer access or an organization.'],
    [
      'PROVISION_ORG_INVITATION_ENDED',
      409,
      'The organization invitation ended. Send a new invitation.',
    ],
  ])('maps %s', async (code, status, text) => {
    await renderApp(
      '/admin/users',
      handlers(true, { '/api/v1/platform/invitations': () => problem(status, code, 'x') }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect((await within(dialog).findAllByText(text)).length).toBeGreaterThan(0);
  });

  it('returns to Organization with the slug marked when it is reserved', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(400, 'ORG_SLUG_RESERVED', 'Reserved.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.type(within(dialog).getByLabelText(/Name/), 'Personal Gym');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(dialog).findByText('That slug is reserved. Choose another.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Slug/)).toBeInvalid();
  });

  it('says a pending invitation exists and links to Pending', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(409, 'PLATFORM_INVITE_PENDING', 'Pending.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(dialog).findByText('This address already has a pending invitation.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'View pending' })).toBeInTheDocument();
  });
});
