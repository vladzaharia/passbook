import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { brandFixture } from './fixtures.ts';

const open = (brand = brandFixture()) =>
  renderApp('/admin/o/o1/brand/brands/b1', {
    session: 'user',
    memberships: [membershipFixture('o1')],
    handlers: { '/api/v1/orgs/o1/brands/b1': () => json(brand) },
  });

describe('Brand detail', () => {
  it('shows pills and the three cards', async () => {
    const { container } = await open();
    expect(await screen.findByRole('heading', { name: 'Northside Kids', level: 1 })).toBeVisible();
    expect(screen.getByText('120 passes')).toBeVisible();
    for (const t of ['Look', 'Used by', 'Wallet IDs'])
      expect(screen.getByRole('heading', { name: t })).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('retires after typing the brand name', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Retire Apple ID' }));
    const dialog = await screen.findByRole('dialog', { name: 'Retire this Apple ID?' });
    expect(
      within(dialog).getByText(/New passes sign with pass.mobile.passbook.northsidekids/),
    ).toBeVisible();
    expect(within(dialog).getByText(/120 passes keep working/)).toBeVisible();
  });

  it('asks to move templates before archiving', async () => {
    const user = userEvent.setup();
    await open(brandFixture({ templates: 3 }));
    await user.click(await screen.findByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive brand' }));
    expect(await screen.findByText('Move its 3 templates first.')).toBeVisible();
  });

  it('says so when the brand is gone', async () => {
    await renderApp('/admin/o/o1/brand/brands/b1', {
      session: 'user',
      memberships: [membershipFixture('o1')],
      handlers: {
        '/api/v1/orgs/o1/brands/b1': () =>
          new Response(
            JSON.stringify({ code: 'NOT_FOUND', status: 404, title: 'x', detail: 'x' }),
            {
              status: 404,
              headers: { 'content-type': 'application/problem+json' },
            },
          ),
      },
    });
    expect(await screen.findByText(/not found/i)).toBeVisible();
  });
});
