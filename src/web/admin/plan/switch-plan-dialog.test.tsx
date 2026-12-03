import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { dailyFixture, ownFixture, planFixture, usageFixture } from './plan-fixtures.ts';

const ISSUES = [
  { path: 'identity.managed/a', message: 'Org: pass.test.0', code: 'apple' },
  { path: 'identity.managed/b', message: 'Kids Club: pass.test.1', code: 'apple' },
  { path: 'identity.managed/c', message: 'Teens: pass.test.2', code: 'apple' },
  { path: 'identity.managed/brand-1', message: 'Teens', code: 'brand' },
];
const BRANDS = [
  { path: 'identity.managed/brand-1', message: 'Kids Club', code: 'brand' },
  { path: 'identity.managed/brand-2', message: 'Teens', code: 'brand' },
];

const refusal = (issues = ISSUES, need = 3) =>
  new Response(
    JSON.stringify({
      type: 'about:blank#OVER_NEW_LIMIT',
      title: 'OVER_NEW_LIMIT',
      status: 409,
      code: 'OVER_NEW_LIMIT',
      detail: 'Backstage includes 1 Pass Type ID.',
      feature: 'identity.managed',
      limit: 1,
      need,
      issues,
    }),
    { status: 409, headers: { 'content-type': 'application/problem+json' } },
  );

const open = (posts: unknown[], issues = ISSUES, need = 3) =>
  renderApp('/admin/o/o1/plan', {
    session: 'user',
    memberships: [
      membershipFixture('o1', {
        orgName: 'Northwind',
        capabilities: ['org:read', 'billing:manage'],
      }),
    ],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/orgs/o1': () => json({ id: 'o1', name: 'Northwind' }),
      '/api/v1/orgs/o1/plan': () => json({ ...planFixture(), preset: 'premium' }),
      '/api/v1/orgs/o1/usage': () => json(usageFixture({})),
      '/api/v1/orgs/o1/usage/daily': () => json(dailyFixture()),
      '/api/v1/orgs/o1/entitlements': () => json(ownFixture([])),
      '/api/v1/orgs/o1/settings': () => json({ timeZone: 'America/Los_Angeles' }),
      '/api/v1/orgs/o1/billing/plan-change/preview': () => refusal(issues, need),
      '/api/v1/orgs/o1/billing/plan-change': (_u, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return json({ effectiveOn: '2026-12-09' });
      },
    },
  });

describe('switch plan dialog', () => {
  it('lists the held IDs, stays disabled until enough are kept, then sends keepAddons', async () => {
    const posts: unknown[] = [];
    await open(posts);
    const plans = within(await screen.findByRole('region', { name: 'Plans' }));
    const row = (await plans.findAllByRole('listitem')).find((li) =>
      /Backstage/.test(li.textContent ?? ''),
    );
    await userEvent.click(within(row as HTMLElement).getByRole('button'));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(await dialog.findByText('2 over')).toBeVisible();
    expect(dialog.getByText('Kids Club')).toBeVisible();
    const apply = dialog.getByRole('button', { name: 'Switch plan' });
    expect(apply).toBeDisabled();
    await userEvent.click(dialog.getByRole('checkbox', { name: /Keep 2 × / }));
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      plan: expect.any(String),
      keepAddons: [{ quantity: 2 }],
    });
  });

  it('offers the keep row when brands, not IDs, drive the need', async () => {
    const posts: unknown[] = [];
    await open(posts, BRANDS);
    const plans = within(await screen.findByRole('region', { name: 'Plans' }));
    const row = (await plans.findAllByRole('listitem')).find((li) =>
      /Backstage/.test(li.textContent ?? ''),
    );
    await userEvent.click(within(row as HTMLElement).getByRole('button'));
    const dialog = within(await screen.findByRole('alertdialog'));
    const apply = dialog.getByRole('button', { name: 'Switch plan' });
    expect(await dialog.findByText('2 over')).toBeVisible();
    expect(apply).toBeDisabled();
    await userEvent.click(dialog.getByRole('checkbox', { name: /Keep 2 × / }));
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ keepAddons: [{ quantity: 2 }] });
  });

  async function openBackstage(posts: unknown[], issues: typeof ISSUES, need: number) {
    await open(posts, issues, need);
    const plans = within(await screen.findByRole('region', { name: 'Plans' }));
    const row = (await plans.findAllByRole('listitem')).find((li) =>
      /Backstage/.test(li.textContent ?? ''),
    );
    await userEvent.click(within(row as HTMLElement).getByRole('button'));
    return within(await screen.findByRole('alertdialog'));
  }

  it('confirms when nothing is over the limit', async () => {
    const dialog = await openBackstage([], ISSUES.slice(0, 1), 1);
    expect(await dialog.findByRole('button', { name: 'Switch plan' })).toBeEnabled();
  });

  it('says how many more IDs than the listed ones', async () => {
    const many = Array.from({ length: 25 }, (_, n) => ({
      path: `identity.managed/id-${n}`,
      message: `Org: pass.test.${n}`,
      code: 'apple',
    }));
    const dialog = await openBackstage([], many, 27);
    expect(await dialog.findByText('and 2 more')).toBeVisible();
  });
});
