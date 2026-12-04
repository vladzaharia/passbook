import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { handlers, open, pickRoles, platformOrgs, toAccess } from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('New user wizard organization picker', () => {
  it('lists directory orgs, never a personal org', async () => {
    await renderApp('/admin/users', handlers(true));
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Zeta Gym' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Admin Personal' })).not.toBeInTheDocument();
  });

  it('never asks for sandbox orgs and searches by name on the server', async () => {
    const urls: URL[] = [];
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/orgs': (u: URL) => {
          urls.push(u);
          const q = u.searchParams.get('q')?.toLowerCase();
          return json({
            items: platformOrgs.filter((o) => !q || o.name.toLowerCase().includes(q)),
            nextCursor: null,
          });
        },
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
    await ui.keyboard('zeta');
    await waitFor(() => expect(urls.some((u) => u.searchParams.get('q') === 'zeta')).toBe(true));
    expect(await screen.findByRole('option', { name: 'Zeta Gym' })).toBeInTheDocument();
    expect(
      urls.every((u) => !['show', 'only'].includes(u.searchParams.get('sandboxes') ?? '')),
    ).toBe(true);
  });
});
