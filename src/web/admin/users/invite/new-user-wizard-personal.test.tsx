import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { handlers, open, pickRoles, toAccess } from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('New user wizard organization picker', () => {
  it('never offers a personal org to a member either', async () => {
    await renderApp('/admin/users', {
      ...handlers(true),
      memberships: [
        membershipFixture('acme', { orgName: 'Acme' }),
        membershipFixture('mine', { orgName: 'Personal', personal: true }),
      ],
    });
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Personal' })).not.toBeInTheDocument();
  });
});
