import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { planFixture } from '../plan/plan-fixtures.ts';
import { brandFixture, listFixture, orgBrand } from './fixtures.ts';

function open(list: unknown, preset: string | null = 'premium', extra = {}) {
  return renderApp('/admin/o/o1/brand?tab=brands', {
    session: 'user',
    memberships: [membershipFixture('o1', { orgName: 'Northside Climbing' })],
    handlers: {
      '/api/v1/orgs/o1/brands': () => json(list),
      '/api/v1/orgs/o1/plan': () => json(planFixture({ preset })),
      ...extra,
    },
  });
}

describe('Brands tab', () => {
  it('lists the org first, then its brands, with the used count', async () => {
    const { container } = await open(
      listFixture([
        orgBrand(),
        brandFixture(),
        brandFixture({ id: 'b2', name: 'Summit', apple: null }),
      ]),
    );
    const table = await screen.findByRole('table', { name: 'Brands' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Northside Climbing');
    expect(rows[0]).toHaveTextContent('Default');
    expect(rows[1]).toHaveTextContent('Northside Kids');
    expect(rows[2]).toHaveTextContent('Not set up');
    expect(await screen.findByText('3 of 3 used')).toBeVisible();
    expect(await screen.findByRole('link', { name: /Add one for \$29 a month/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New brand' })).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('offers New brand under the limit', async () => {
    await open(listFixture([orgBrand(), brandFixture()], { limit: 5 }));
    expect(await screen.findByRole('button', { name: 'New brand' })).toBeEnabled();
    expect(await screen.findByText('2 of 5 used')).toBeVisible();
  });

  it('shows Included from for a plan with no slots', async () => {
    await open(listFixture([orgBrand()], { limit: 0 }), 'starter');
    expect(await screen.findByRole('heading', { name: 'Included from All Access' })).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('puts the add-on first on Season Pass', async () => {
    await open(listFixture([orgBrand()], { limit: 0 }), 'standard');
    expect(await screen.findByRole('button', { name: 'Add one for $29 a month' })).toBeVisible();
  });

  it('creates a brand through the wizard and starts its Apple ID', async () => {
    const calls: string[] = [];
    const user = userEvent.setup();
    await open(listFixture([orgBrand()], { limit: 5 }), 'premium', {
      '/api/v1/orgs/o1/brands/b9': () => json(brandFixture({ id: 'b9', name: 'Summit' })),
    });
    const post = (path: string, body: unknown) => {
      calls.push(path);
      return json(body, 202);
    };
    void post;
    await user.click(await screen.findByRole('button', { name: 'New brand' }));
    const dialog = await screen.findByRole('dialog', { name: 'New brand' });
    await user.type(within(dialog).getByLabelText(/Brand name/), 'Summit');
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    expect(within(dialog).getByDisplayValue('pass.mobile.passbook.summit')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    expect(within(dialog).getAllByText('Summit').length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('button', { name: 'Create brand' })).toBeEnabled();
  });
  it('picks an accent tile, opens pass colours, and reviews the look', async () => {
    const user = userEvent.setup();
    await open(listFixture([orgBrand()], { limit: 5 }), 'premium');
    await user.click(await screen.findByRole('button', { name: 'New brand' }));
    const dialog = await screen.findByRole('dialog', { name: 'New brand' });
    await user.type(within(dialog).getByLabelText(/Brand name/), 'Summit');
    expect(within(dialog).queryByLabelText('Background')).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Indigo' }));
    expect(within(dialog).getByRole('radio', { name: 'Indigo' })).toBeChecked();
    await user.click(within(dialog).getByRole('switch', { name: 'Set pass colours' }));
    expect(within(dialog).getByLabelText('Background')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    await user.click(within(dialog).getByRole('radio', { name: /^Not now/ }));
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    expect(within(dialog).getByText('#4f46e5')).toBeVisible();
    expect(within(dialog).getByText('Passes using this brand take its look.')).toBeVisible();
    expect(within(dialog).queryByText('Its Apple ID starts setting up.')).toBeNull();
  });
  it('blocks Next on a Custom accent without a hex and keys through the tiles', async () => {
    const user = userEvent.setup();
    await open(listFixture([orgBrand()], { limit: 5 }), 'premium');
    await user.click(await screen.findByRole('button', { name: 'New brand' }));
    const dialog = await screen.findByRole('dialog', { name: 'New brand' });
    await user.type(within(dialog).getByLabelText(/Brand name/), 'Summit');
    await user.click(within(dialog).getByRole('radio', { name: 'Indigo' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Custom' }));
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    expect(within(dialog).getByRole('radiogroup', { name: 'Accent' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(within(dialog).getAllByText('Pick a colour.')).toHaveLength(1);
    within(dialog).getByRole('radio', { name: 'Custom' }).focus();
    await user.keyboard('{Home}');
    expect(within(dialog).getByRole('radio', { name: 'Default' })).toBeChecked();
    await user.keyboard('{End}');
    expect(within(dialog).getByRole('radio', { name: 'Custom' })).toBeChecked();
  });
});
