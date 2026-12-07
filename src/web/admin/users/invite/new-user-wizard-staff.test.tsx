import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { problem, renderApp } from '@/web/lib/test-utils.tsx';
import {
  chooseOrg,
  handlers,
  next,
  open,
  pickRoles,
  sendOk,
  toAccess,
} from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

const row = (dialog: HTMLElement, n: number) =>
  within(dialog).getByRole('region', { name: `Organization ${n}` });

describe('New user wizard, staff without Console', () => {
  it('shows no role picker, sends no roles and reviews the row as Staff', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    expect(within(dialog).queryByRole('checkbox', { name: 'Issuer' })).toBeNull();
    expect(within(dialog).getByRole('switch', { name: 'Also scan staff here' })).toBeChecked();
    await next(ui, dialog);
    expect(within(dialog).getAllByText('Staff').length).toBeGreaterThan(1);
    expect(within(dialog).getByText('Role')).toBeInTheDocument();
    expect(within(dialog).queryByText('Linked')).toBeNull();
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    const orgs = (bodies[0] as { orgs: Record<string, unknown>[] }).orgs;
    expect(orgs).toEqual([{ mode: 'existing', orgId: 'acme', staff: true }]);
  });

  it('keeps the roles with Console Access chosen', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access', 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies[0]).toMatchObject({
      orgs: [{ mode: 'existing', orgId: 'acme', roles: ['pass_operator'], staff: true }],
    });
  });

  it('shows the staff eligibility refusal on the switch of row 2', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () =>
          problem(422, 'VALIDATION_FAILED', 'Staff not allowed.', [
            { path: 'orgs.1.staff', message: 'This organization has no staff seats.' },
          ]),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('button', { name: 'Add organization' }));
    await ui.click(within(row(dialog, 2)).getByRole('combobox', { name: /Organization/ }));
    await ui.click(await screen.findByRole('option', { name: 'Zeta Gym' }));
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(row(dialog, 2)).findByText('This organization has no staff seats.'),
    ).toBeInTheDocument();
    expect(within(row(dialog, 1)).queryByText(/no staff seats/)).toBeNull();
    expect(
      within(row(dialog, 2)).getByRole('switch', { name: 'Also scan staff here' }),
    ).toBeInvalid();
  });
});

describe('New user wizard, new organization needs Console', () => {
  it('offers only existing organizations to staff without Console', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    expect(within(dialog).queryByRole('radio', { name: 'New' })).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: /Organization/ })).toBeInTheDocument();
  });

  it('turns a New row into an Existing one when Console is turned off', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access', 'Staff');
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    expect(within(dialog).getByRole('textbox', { name: /Name/ })).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Back' }));
    await ui.click(within(dialog).getByRole('checkbox', { name: /Console Access/ }));
    await next(ui, dialog);
    expect(within(dialog).queryByRole('radio', { name: 'New' })).toBeNull();
    expect(within(dialog).queryByRole('textbox', { name: /Name/ })).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: /Organization/ })).toBeInTheDocument();
  });

  it('shows the mode refusal on its row', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () =>
          problem(422, 'VALIDATION_FAILED', 'Refused.', [
            { path: 'orgs.0.mode', message: 'A new organization needs Console Access.' },
          ]),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Staff');
    await chooseOrg(ui, dialog, 'Acme');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(row(dialog, 1)).findByText('A new organization needs Console Access.'),
    ).toBeInTheDocument();
  });
});

describe('New user wizard, organization step', () => {
  it('offers neither sandbox nor personal organizations', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Zeta Gym' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Sandbox Gym' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Admin Personal' })).toBeNull();
  });

  it('says why Next is blocked while seats load, on the row', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, { '/api/v1/platform/orgs/acme/plan': () => new Promise<Response>(() => {}) }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await chooseOrg(ui, dialog, 'Acme');
    await ui.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await next(ui, dialog);
    expect(
      await within(row(dialog, 1)).findByText('Still loading. Try again in a moment.'),
    ).toBeInTheDocument();
  });
});
