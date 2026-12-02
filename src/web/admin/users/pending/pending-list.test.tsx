import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '@/web/lib/test-utils.tsx';

const invitation = (over: Record<string, unknown>) => ({
  id: 'i1',
  email: 'new@example.com',
  name: 'New Person',
  groups: ['g1'],
  developer: true,
  support: false,
  personal: true,
  org: { mode: 'new', id: null, name: 'Penguin Works', roles: ['org_admin'] },
  state: 'pending',
  createdAt: 1,
  expiresAt: 2,
  acceptedAt: null,
  revokedAt: null,
  createdBy: { kind: 'user', id: 'u1', name: null },
  ...over,
});
const idp = {
  connected: true,
  mode: 'live',
  frozen: false,
  keyExpiresAt: null,
  problems: [],
  budget: {},
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
};

function setup(calls: string[]) {
  return {
    session: 'admin' as const,
    handlers: {
      '/api/v1/users': () => json({ items: [], nextCursor: null }),
      '/api/v1/platform/idp': () => json(idp),
      '/api/v1/platform/invitations': () => json({ items: [invitation({})], nextCursor: null }),
      '/api/v1/platform/invitations/i1': () => {
        calls.push('revoke');
        return json({ ok: true });
      },
      '/api/v1/platform/invitations/i1/resend': () => {
        calls.push('resend');
        return json({ ...invitation({}), link: 'https://x.test/l' });
      },
    } as never,
  };
}

describe('Users pending', () => {
  it('lists invitations and resends one', async () => {
    const calls: string[] = [];
    await renderApp('/admin/users', setup(calls));
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('radio', { name: 'Pending' }));
    expect(await screen.findByText('New Person')).toBeInTheDocument();
    expect(screen.getByText('Developer, Personal org, 1 group')).toBeInTheDocument();
    expect(screen.getByText('Penguin Works')).toBeInTheDocument();
    await ui.click(screen.getByRole('button', { name: /Actions for new@example.com/ }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Resend' }));
    await waitFor(() => expect(calls).toContain('resend'));
  });

  it('revokes after the confirm', async () => {
    const calls: string[] = [];
    await renderApp('/admin/users', setup(calls));
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('radio', { name: 'Pending' }));
    await ui.click(await screen.findByRole('button', { name: /Actions for new@example.com/ }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Revoke' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Revoke the invitation for New Person/)).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(calls).toContain('revoke'));
  });

  it('shows an ended organization invitation as Revoked without a date', async () => {
    const calls: string[] = [];
    const cfg = setup(calls);
    (cfg.handlers as Record<string, unknown>)['/api/v1/platform/invitations'] = () =>
      json({ items: [invitation({ state: 'revoked', revokedAt: null })], nextCursor: null });
    await renderApp('/admin/users', cfg);
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('radio', { name: 'Pending' }));
    expect(await screen.findByText('Revoked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
  });
});
