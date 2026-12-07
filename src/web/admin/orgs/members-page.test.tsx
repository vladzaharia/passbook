import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { handlers, next, sendOk } from '../users/invite/provision-test-kit.tsx';

const acme = membershipFixture('acme', { orgName: 'Acme' });
const lists = {
  '/api/v1/orgs/acme/memberships': () => json({ items: [], nextCursor: null }),
  '/api/v1/orgs/acme/invitations': () => json({ items: [], nextCursor: null }),
};

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('Members page header', () => {
  it('shows one Invite member button that opens the plain invite dialog without provisioning', async () => {
    const kit = handlers(false, lists);
    await renderApp('/admin/o/acme/members', { ...kit, memberships: [acme] });
    const ui = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Members', level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New user' })).toBeNull();
    const buttons = screen.getAllByRole('button', { name: 'Invite member' });
    expect(buttons.length).toBeGreaterThan(0);
    await ui.click(buttons[0] as HTMLElement);
    expect(await screen.findByRole('dialog', { name: 'Invite member' })).toBeVisible();
    expect(screen.queryByRole('radio', { name: 'New' })).toBeNull();
  });

  it('opens the wizard fixed to this org when the viewer may provision, and sends its id', async () => {
    const bodies: unknown[] = [];
    const kit = handlers(true, {
      ...lists,
      ...sendOk(bodies),
      '/api/v1/platform/orgs/acme/plan': handlers(true).handlers['/api/v1/platform/orgs/acme/plan'],
    });
    await renderApp('/admin/o/acme/members', { ...kit, memberships: [acme] });
    const ui = userEvent.setup();
    await screen.findByRole('heading', { name: 'Members', level: 1 });
    expect(screen.queryByRole('button', { name: 'New user' })).toBeNull();
    await ui.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite member' });
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    expect(within(dialog).getByRole('checkbox', { name: 'Console Access' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Developer Access' })).toBeEnabled();
    await next(ui, dialog);
    expect(within(dialog).getByText('Acme')).toBeInTheDocument();
    expect(within(dialog).queryByRole('combobox')).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: 'New' })).toBeNull();
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      expect.objectContaining({
        email: 'new@example.com',
        orgs: [
          expect.objectContaining({ mode: 'existing', orgId: 'acme', roles: ['pass_operator'] }),
        ],
      }),
    ]);
  });
});
