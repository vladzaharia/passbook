import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json } from '@/web/lib/test-utils.tsx';
import { handlers, member, renderMembers } from './org-access-fixtures.ts';

const list = (idpRoles: string[]) => ({
  '/api/v1/orgs/o1/memberships': () => json({ items: [member()], nextCursor: null, idpRoles }),
});

describe('Polaris ID group notice on Members', () => {
  it('shows it in the invite review for a role that carries a rule', async () => {
    await renderMembers({ handlers: handlers(list(['pass_operator'])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite member' });
    await user.type(within(dialog).getByLabelText('Emails'), 'a@example.test');
    await user.click(within(dialog).getByRole('button', { name: /^(Next|Review)$/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await user.click(within(dialog).getByRole('button', { name: /^(Next|Review)$/ }));
    expect(
      await within(dialog).findByText('Issuer also adds them to a Polaris ID group.'),
    ).toBeInTheDocument();
  });

  it('shows nothing in the invite review when no selected role has a rule', async () => {
    await renderMembers({ handlers: handlers(list(['pass_operator'])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite member' });
    await user.type(within(dialog).getByLabelText('Emails'), 'a@example.test');
    await user.click(within(dialog).getByRole('button', { name: /^(Next|Review)$/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Designer' }));
    await user.click(within(dialog).getByRole('button', { name: /^(Next|Review)$/ }));
    await within(dialog).findByText('a@example.test');
    expect(within(dialog).queryByText(/Polaris ID group/)).not.toBeInTheDocument();
  });

  it('shows it in the change-roles dialog for an added role, not for one already held', async () => {
    await renderMembers({ handlers: handlers(list(['pass_operator', 'billing'])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Ada Lovelace' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Change roles' }));
    const dialog = await screen.findByRole('dialog', { name: /Change roles for/ });
    expect(within(dialog).queryByText(/Polaris ID group/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Billing' }));
    expect(
      await within(dialog).findByText('Billing also adds them to a Polaris ID group.'),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Billing' }));
    await waitFor(() =>
      expect(within(dialog).queryByText(/Polaris ID group/)).not.toBeInTheDocument(),
    );
  });

  it('shows nothing when the server sends no idpRoles', async () => {
    await renderMembers({
      handlers: handlers({
        '/api/v1/orgs/o1/memberships': () => json({ items: [member()], nextCursor: null }),
      }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Ada Lovelace' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Change roles' }));
    const dialog = await screen.findByRole('dialog', { name: /Change roles for/ });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Billing' }));
    expect(within(dialog).queryByText(/Polaris ID group/)).not.toBeInTheDocument();
  });
});
