import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json } from '@/web/lib/test-utils.tsx';
import { brandFixture, listFixture, orgBrand } from '../../brands/fixtures.ts';
import { templateDetail } from '../../passes/test-fixtures.ts';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { TemplateBrandSelect } from './template-brand-select.tsx';

afterEach(() => vi.restoreAllMocks());

const brands = listFixture(
  [
    orgBrand(),
    brandFixture(),
    brandFixture({ id: 'b2', name: 'Summit Yoga', status: 'retiring', apple: null }),
  ],
  { limit: 3 },
);
const show = (over: { draft?: string | null; stay?: string | null }) =>
  renderTags(<TemplateBrandSelect templateId="t1" orgId="o1" canEdit />, {
    '/api/v1/templates/t1': () => json(templateDetail({ id: 't1', brandId: over.draft ?? null })),
    '/api/v1/orgs/o1/brands': () => json(brands),
    '/api/v1/templates/t1/brand/preview': () =>
      json({ livePassesStay: 120, livePasses: 120, stayBrandId: over.stay ?? null }),
    '/api/v1/platform/apple/identity-moves/preview': () =>
      json({ toIdentityId: 'i1', passes: 120, registered: 0, holders: 0, kept: {} }),
  });

describe('Template brand select', () => {
  it('disables a retiring brand and confirms a change with the preview count', async () => {
    const user = userEvent.setup();
    show({});
    await user.click(await screen.findByRole('combobox'));
    expect(await screen.findByRole('option', { name: /Summit Yoga · Retiring/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Northside Kids' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change brand' });
    expect(
      await within(dialog).findByText(
        'New Live passes use Northside Kids after the next release. 120 passes stay on Northside Climbing.',
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Change' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Change and move passes' })).toBeVisible();
  });

  it('shows the stay line after a Live release and opens Move', async () => {
    const user = userEvent.setup();
    show({ draft: 'b1', stay: null });
    expect(await screen.findByText('120 passes stay on Northside Climbing')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move passes' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Move 120 passes' })).toBeEnabled(),
    );
    expect(within(dialog).getByText('Holders get the new pass by email.')).toBeVisible();
  });

  it('hides the stay line when the Live passes carry the draft brand', async () => {
    show({ draft: 'b1', stay: 'b1' });
    await screen.findByRole('combobox');
    await waitFor(() => expect(screen.queryByText(/passes stay on/)).toBeNull());
  });

  it('names the brand the server says the Live passes carry', async () => {
    show({ draft: null, stay: 'b1' });
    expect(await screen.findByText('120 passes stay on Northside Kids')).toBeVisible();
  });
});
