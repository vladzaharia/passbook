import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { planFixture } from '@/web/admin/plan/plan-fixtures.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { next } from './wizard-test-utils.ts';

async function rateOptions(rateTier: 't60' | 't3000' | null) {
  await renderApp('/admin/o/o1/api-keys', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'North' })],
    handlers: {
      '/api/v1/orgs/o1/plan': () => json(planFixture({ rateTier })),
      '/api/v1/api-keys': () => json({ items: [], nextCursor: null, revokedCount: 0 }),
    },
  });
  const user = userEvent.setup();
  await screen.findByText(/^No (active )?API keys$/);
  await user.click(screen.getByRole('button', { name: 'New API key' }));
  const dialog = await screen.findByRole('dialog', { name: 'New API key' });
  await user.type(within(dialog).getByLabelText(/Name/), 'Mine');
  await next(user, dialog);
  await next(user, dialog);
  const group = await within(dialog).findByRole('radiogroup', { name: 'Rate' });
  return within(group)
    .getAllByRole('radio')
    .map((o) => o.textContent ?? '');
}

describe('the rate choices follow the plan', () => {
  it('a Stub admin sees the plan default and tiers up to t60 only', async () => {
    expect(await rateOptions('t60')).toEqual(['Plan default', '60 a minute']);
  });

  it('a plan at t3000 offers every tier up to it', async () => {
    expect(await rateOptions('t3000')).toEqual([
      'Plan default',
      '60 a minute',
      '120 a minute',
      '600 a minute',
      '3,000 a minute',
    ]);
  });

  it('a plan with no tier offers up to t600', async () => {
    expect((await rateOptions(null)).at(-1)).toBe('600 a minute');
  });
});
