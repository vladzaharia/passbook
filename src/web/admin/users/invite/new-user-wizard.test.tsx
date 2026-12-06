import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import {
  chooseOrg,
  handlers,
  next,
  open,
  pickRoles,
  planOf,
  sendOk,
  toAccess,
} from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('New user wizard', () => {
  it('is hidden while the binding is absent', async () => {
    await renderApp('/admin/users', handlers(false));
    expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New user' })).toBeNull();
  });

  it('lists only the shipped roles, with no tabs, hints or raw group names', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    expect(
      within(dialog)
        .getAllByRole('checkbox')
        .map((c) => c.getAttribute('aria-labelledby')),
    ).toHaveLength(5);
    for (const name of [
      'Platform Admin',
      'Developer Access',
      'Console Access',
      'Staff',
      'Personal',
    ]) {
      expect(within(dialog).getByRole('checkbox', { name })).not.toBeChecked();
    }
    expect(within(dialog).queryByRole('tablist')).toBeNull();
    expect(within(dialog).queryByText(/Support|Beta|passbook_/)).toBeNull();
    expect(dialog.textContent).not.toMatch(/Pocket\s+ID/);
  });

  it('sends developer access alone, with no organization, and shows no link', async () => {
    const bodies: unknown[] = [];
    const keys: (string | null)[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies, keys)));
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await ui.type(within(dialog).getByLabelText('Name'), 'New Person');
    await next(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    expect(within(dialog).getByRole('heading', { name: 'Check and send' })).toBeInTheDocument();
    expect(within(dialog).getByText('Developer Access')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(screen.queryByText(/p_secret/)).toBeNull();
    expect(screen.getByText('Sent to n•••@example.com. Expires in 7 days.')).toBeInTheDocument();
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        name: 'New Person',
        groups: [],
        developer: true,
        support: false,
        personal: false,
        platformAdmin: false,
      },
    ]);
    expect(keys[0]).toBeTruthy();
  });

  it('sends Personal on its own, explicitly', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Personal');
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        groups: [],
        developer: false,
        support: false,
        personal: true,
        platformAdmin: false,
      },
    ]);
  });

  it('skips Organizations without Console Access', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    expect(within(dialog).queryByRole('combobox', { name: /Organization/ })).toBeNull();
  });

  it('shows a field error and holds Next until a role is chosen', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await next(ui, dialog);
    expect((await within(dialog).findAllByText('Choose a role.')).length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('checkbox', { name: 'Personal' })).toBeInTheDocument();
  });

  it('sends Console Access for an existing organization, picked from every org', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Admin Personal' })).toBeNull();
    await ui.click(screen.getByRole('option', { name: 'Acme' }));
    expect(await within(dialog).findByText(/1 of 5 console users/)).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    expect(within(dialog).getByText('Season Pass')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        groups: [],
        developer: false,
        support: false,
        personal: false,
        platformAdmin: false,
        orgs: [{ mode: 'existing', orgId: 'acme', roles: ['pass_operator'], staff: false }],
      },
    ]);
  });

  it('shows the count, the plan and Upgrade at the seat limit, and holds Next', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, { '/api/v1/platform/orgs/acme/plan': () => json(planOf(5, 5)) }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    expect(await within(dialog).findByText(/5 of 5 console users/)).toHaveTextContent(
      'Season Pass',
    );
    const upgrade = within(dialog).getByRole('link', { name: /Upgrade/ });
    expect(upgrade).toHaveAttribute('href', '/admin/o/acme/plan');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    expect((await within(dialog).findAllByText('No console seats left.')).length).toBeGreaterThan(
      0,
    );
    expect(within(dialog).queryByRole('button', { name: 'Send invitation' })).toBeNull();
  });

  it('sends all three roles together', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access', 'Console Access', 'Personal');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        groups: [],
        developer: true,
        support: false,
        personal: true,
        platformAdmin: false,
        orgs: [{ mode: 'existing', orgId: 'acme', roles: ['pass_operator'], staff: false }],
      },
    ]);
  });

  it('clears the organization row when Console Access is unchecked, and sends no org', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('button', { name: /Access/ }));
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Console Access' }));
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Personal' }));
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).not.toHaveProperty('org');
    await ui.click(screen.getByRole('button', { name: 'Done' }));
    const again = await open();
    await toAccess(again.ui, again.dialog);
    await pickRoles(again.ui, again.dialog, 'Console Access');
    expect(within(again.dialog).getByRole('combobox', { name: /Organization/ })).toHaveTextContent(
      /Choose an organization/,
    );
  });

  it('sends a new organization with the chosen plan tile', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.type(within(dialog).getByLabelText(/Name/), 'Rain City Fit');
    expect(within(dialog).getByLabelText(/Slug/)).toHaveValue('rain-city-fit');
    const tiles = within(dialog).getByRole('radiogroup', { name: 'Plan' });
    expect(within(tiles).queryByRole('radio', { name: /Developer|Legacy/ })).toBeNull();
    expect(within(tiles).getAllByRole('radio')).toHaveLength(5);
    expect(within(dialog).getByRole('button', { name: 'Compare plans' })).toBeInTheDocument();
    await ui.click(within(tiles).getByRole('radio', { name: /Admit One/ }));
    await next(ui, dialog);
    expect(within(dialog).getAllByText('Rain City Fit').length).toBeGreaterThan(0);
    expect(within(dialog).getByText('Admit One (new)')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).toMatchObject({
      personal: false,
      platformAdmin: false,
      orgs: [
        {
          mode: 'new',
          name: 'Rain City Fit',
          slug: 'rain-city-fit',
          preset: 'starter',
          staff: false,
        },
      ],
    });
  });

  it('returns to Organizations with the slug marked when it is taken', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(409, 'PROVISION_SLUG_TAKEN', 'Slug taken.'),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.type(within(dialog).getByLabelText(/Name/), 'Rain City Fit');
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
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Send invitation' })).toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    );
    expect(within(dialog).getAllByText('Polaris ID is in dry run.').length).toBeGreaterThan(0);
  });
});
