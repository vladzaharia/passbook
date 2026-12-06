import { screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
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

type Ui = ReturnType<typeof userEvent.setup>;

const planWith = (orgId: string, used: number, limit: number | null) => ({
  ...planOf(0, null),
  orgId,
  limits: [{ key: 'scanning.staff', limit, used }],
});

const row = (dialog: HTMLElement, n: number) =>
  within(dialog).getByRole('region', { name: `Organization ${n}` });

async function addOrg(ui: Ui, dialog: HTMLElement) {
  await ui.click(within(dialog).getByRole('button', { name: 'Add organization' }));
}

async function chooseIn(ui: Ui, dialog: HTMLElement, n: number, name: string) {
  await ui.click(within(row(dialog, n)).getByRole('combobox', { name: /Organization/ }));
  await ui.click(await screen.findByRole('option', { name }));
}

describe('New user wizard organizations', () => {
  it('sends two rows, an existing one and a new one, with Staff linked in each', async () => {
    const bodies: unknown[] = [];
    await renderApp(
      '/admin/users',
      handlers(true, {
        ...sendOk(bodies),
        '/api/v1/platform/orgs/acme/plan': () => json(planWith('acme', 1, 5)),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access', 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await addOrg(ui, dialog);
    await ui.click(within(row(dialog, 2)).getByRole('radio', { name: 'New' }));
    await ui.type(within(row(dialog, 2)).getByLabelText(/Name/), 'Rain City Fit');
    await next(ui, dialog);
    expect(within(dialog).getByText('Organization 1')).toBeInTheDocument();
    expect(within(dialog).getByText('Organization 2')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).toMatchObject({
      platformAdmin: false,
      orgs: [
        { mode: 'existing', orgId: 'acme', roles: ['pass_operator'], staff: true },
        { mode: 'new', name: 'Rain City Fit', slug: 'rain-city-fit', staff: true },
      ],
    });
  });

  it('shows the staff link only with Staff chosen, and a per-org switch from the second row on', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    expect(within(dialog).queryByRole('switch', { name: 'Also scan staff here' })).toBeNull();
    await ui.click(within(dialog).getByRole('button', { name: 'Back' }));
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Staff' }));
    await next(ui, dialog);
    const first = within(row(dialog, 1)).getByRole('switch', { name: 'Also scan staff here' });
    expect(first).toBeChecked();
    expect(first).toBeDisabled();
    await addOrg(ui, dialog);
    const second = within(row(dialog, 2)).getByRole('switch', { name: 'Also scan staff here' });
    expect(second).toBeChecked();
    expect(second).toBeEnabled();
    await ui.click(second);
    expect(second).not.toBeChecked();
  });

  it('sends staff false for a row whose switch is off', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    await ui.click(within(row(dialog, 1)).getByRole('radio', { name: 'New' }));
    await ui.type(within(row(dialog, 1)).getByLabelText(/Name/), 'One');
    await addOrg(ui, dialog);
    await ui.click(within(row(dialog, 2)).getByRole('radio', { name: 'New' }));
    await ui.type(within(row(dialog, 2)).getByLabelText(/Name/), 'Two');
    await ui.click(within(row(dialog, 2)).getByRole('switch', { name: 'Also scan staff here' }));
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).toMatchObject({
      orgs: [
        { mode: 'new', name: 'One', staff: true },
        { mode: 'new', name: 'Two', staff: false },
      ],
    });
  });

  it('shows staff seats full with the count and Upgrade, and holds Next', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, { '/api/v1/platform/orgs/acme/plan': () => json(planWith('acme', 3, 3)) }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    expect(await within(dialog).findByText(/3 of 3 staff/)).toHaveTextContent('Standard');
    expect(within(dialog).getByRole('link', { name: /Upgrade/ })).toHaveAttribute(
      'href',
      '/admin/o/acme/plan',
    );
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    expect(await within(dialog).findAllByText('No staff seats left.')).not.toHaveLength(0);
  });

  it('selects the other roles with Platform Admin and asks for no organization', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Platform Admin' }));
    for (const name of ['Developer Access', 'Console Access', 'Staff'])
      expect(within(dialog).getByRole('checkbox', { name })).toBeChecked();
    await next(ui, dialog);
    expect(within(dialog).queryByRole('button', { name: 'Add organization' })).toBeNull();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).toMatchObject({ platformAdmin: true, developer: true });
    expect(bodies[0]).not.toHaveProperty('orgs');
  });

  it('marks the problem on row 2 and not row 1', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await addOrg(ui, dialog);
    await ui.click(within(row(dialog, 2)).getByRole('radio', { name: 'New' }));
    await ui.type(within(row(dialog, 2)).getByLabelText(/Name/), 'Two');
    await ui.clear(within(row(dialog, 2)).getByLabelText(/Slug/));
    await ui.type(within(row(dialog, 2)).getByLabelText(/Slug/), 'A');
    await next(ui, dialog);
    expect(
      await within(row(dialog, 2)).findByText('Use 2 to 64 lowercase letters, digits or hyphens.'),
    ).toBeInTheDocument();
    expect(within(row(dialog, 2)).getByLabelText(/Slug/)).toBeInvalid();
    expect(within(row(dialog, 1)).queryByText(/lowercase letters/)).toBeNull();
  });

  it('marks a missing organization and roles on row 2', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await addOrg(ui, dialog);
    await next(ui, dialog);
    expect(await within(row(dialog, 2)).findByText('Choose an organization.')).toBeInTheDocument();
  });

  it('maps a server refusal to the row it names', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(409, 'PROVISION_SLUG_TAKEN', 'Slug taken.'),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await addOrg(ui, dialog);
    await ui.click(within(row(dialog, 2)).getByRole('radio', { name: 'New' }));
    await ui.type(within(row(dialog, 2)).getByLabelText(/Name/), 'Rain City Fit');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() =>
      expect(
        within(row(dialog, 2)).getByText('That slug is taken. Choose another.'),
      ).toBeInTheDocument(),
    );
    expect(within(row(dialog, 2)).getByLabelText(/Slug/)).toBeInvalid();
    expect(within(row(dialog, 1)).queryByText('That slug is taken. Choose another.')).toBeNull();
  });

  it('refuses the same organization twice', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await addOrg(ui, dialog);
    await chooseIn(ui, dialog, 2, 'Acme');
    await ui.click(within(row(dialog, 2)).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    expect(await within(dialog).findByText('An organization is listed twice.')).toBeInTheDocument();
  });
});
