import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { handlers, next, open } from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('New user wizard organization picker', () => {
  it('never offers a personal org', async () => {
    await renderApp('/admin/users', {
      ...handlers(true),
      memberships: [
        membershipFixture('acme', { orgName: 'Acme' }),
        membershipFixture('mine', { orgName: 'Personal', personal: true }),
      ],
    });
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('radio', { name: 'Existing' }));
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Personal' })).not.toBeInTheDocument();
  });
});
