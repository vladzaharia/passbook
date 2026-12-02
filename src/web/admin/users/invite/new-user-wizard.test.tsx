import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { created, handlers, next, open } from './provision-test-kit.tsx';

describe('New user wizard', () => {
  it('is hidden while the binding is absent', async () => {
    await renderApp('/admin/users', handlers(false));
    expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New user' })).toBeNull();
  });

  it('sends developer access with a personal org and sends it, with no link to copy', async () => {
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
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(screen.queryByText(/p_secret/)).toBeNull();
    expect(screen.getByText('Sent to n•••@example.com. Expires in 7 days.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View pending' })).toBeInTheDocument();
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
