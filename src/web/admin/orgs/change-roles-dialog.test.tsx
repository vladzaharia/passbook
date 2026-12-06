import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { createQueryClient } from '@/web/lib/query-client.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { ChangeRolesDialog } from './change-roles-dialog.tsx';
import { member, openRoles } from './org-access-fixtures.ts';

function renderDialog(props: Partial<Parameters<typeof ChangeRolesDialog>[0]> = {}) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ChangeRolesDialog
        member={member()}
        name="Ada Lovelace"
        orgId="o1"
        onClose={() => {}}
        onSave={async () => true}
        {...props}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  stubFetch({ '/api/v1/orgs/o1/roles': () => json(openRoles()) });
});
afterEach(() => vi.unstubAllGlobals());

describe('ChangeRolesDialog', () => {
  it('starts from the roles, saves the change and closes', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    renderDialog({ onClose, onSave });
    const dialog = await screen.findByRole('dialog', { name: 'Change roles for Ada Lovelace' });
    expect(within(dialog).getByRole('checkbox', { name: 'Designer' })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect((await axe(dialog)).violations).toEqual([]);
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Issuer' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 'member-1' }), [
        'template_author',
      ]),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('stays open on the draft when the save fails', async () => {
    const onClose = vi.fn();
    renderDialog({ name: 'Ada', onClose, onSave: async () => false });
    const dialog = await screen.findByRole('dialog');
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Admin' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('checkbox', { name: 'Admin' })).toBeChecked();
  });

  it('locks a role the plan lacks and links Upgrade only with a plan page', async () => {
    const info = (role: string, label: string, over = {}) => ({
      role,
      label,
      summary: label,
      rank: 0,
      capabilities: [],
      requiresAdvanced: false,
      available: true,
      includedFrom: null,
      ...over,
    });
    stubFetch({
      '/api/v1/orgs/o1/roles': () =>
        json({
          orgId: 'o1',
          levels: [info('read_only', 'Viewer')],
          addOns: [
            info('integration_admin', 'Integrations', {
              available: false,
              includedFrom: { id: 'backstage', name: 'Backstage' },
            }),
          ],
        }),
    });
    renderDialog({ member: member({ roles: ['read_only'] }) });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('checkbox', { name: 'Integrations' })).toBeDisabled(),
    );
    expect(within(dialog).getByText(/Included from/)).toHaveTextContent('Backstage');
    expect(within(dialog).queryByRole('link', { name: /Upgrade/ })).toBeNull();
  });
});
