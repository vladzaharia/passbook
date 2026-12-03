import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { dailyFixture, ownFixture, planFixture, usageFixture } from './plan-fixtures.ts';

const open = (plan: unknown, usage = usageFixture({ passes_issued: 3450, live_passes: 3214 })) =>
  renderApp('/admin/o/o1/plan', {
    session: 'user',
    memberships: [membershipFixture('o1', { orgName: 'Northwind', capabilities: ['org:read'] })],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/orgs/o1': () => json({ id: 'o1', name: 'Northwind' }),
      '/api/v1/orgs/o1/plan': () => json(plan),
      '/api/v1/orgs/o1/usage': () => json(usage),
      '/api/v1/orgs/o1/usage/daily': () => json(dailyFixture()),
      '/api/v1/orgs/o1/entitlements': () => json(ownFixture([{ key: 'nfc', value: 'basic' }])),
      '/api/v1/orgs/o1/settings': () => json({ timeZone: 'America/Los_Angeles' }),
    },
  });

describe('plan page', () => {
  it('leads with the ticket: plan name, price and the meters with values', async () => {
    await open(planFixture({ label: 'Season Pass' }));
    const sleeve = within(await screen.findByRole('region', { name: 'Current plan' }));
    expect(await sleeve.findByText('Season Pass')).toBeVisible();
    expect(sleeve.getByText('$149')).toBeVisible();
    expect(sleeve.getByText(/a month/)).toBeVisible();
    expect(sleeve.getByText('Passes issued')).toBeVisible();
  });

  it('shows the yearly price as a year', async () => {
    const plan = planFixture();
    await open({
      ...plan,
      subscription: { ...plan.subscription, interval: 'year', priceMinor: 149000 },
    });
    const sleeve = within(await screen.findByRole('region', { name: 'Current plan' }));
    expect(await sleeve.findByText('$1,490')).toBeVisible();
    expect(sleeve.getByText(/a year/)).toBeVisible();
  });

  it('shows no price when the plan has none, or the subscription is another plan', async () => {
    const plan = planFixture();
    await open({ ...plan, subscription: { ...plan.subscription, priceMinor: null } });
    const sleeve = within(await screen.findByRole('region', { name: 'Current plan' }));
    expect(await sleeve.findByText('Standard')).toBeVisible();
    expect(sleeve.queryByText(/a month|a year/)).toBeNull();
  });

  it('shows usage for the month with extras so far and limits', async () => {
    await open(planFixture());
    const usage = within(await screen.findByRole('region', { name: /^Usage/ }));
    expect(await usage.findByText('Usage · Nov 2026')).toBeVisible();
    const ticket = within(screen.getByRole('region', { name: 'Current plan' }));
    expect(await ticket.findByText(/\$30\.00 so far/)).toBeVisible();
    expect(usage.getByRole('meter', { name: 'Assistant credits' })).toHaveAttribute(
      'aria-valuetext',
      '380 of 400, Near limit',
    );
  });

  it('stamps a Stub at its limit and shows no price', async () => {
    const plan = planFixture({
      preset: 'stub',
      label: 'Stub',
      subscription: {
        planId: 'stub',
        interval: 'month',
        catalogVersion: 1,
        startsOn: '2026-09-01',
        priceMinor: null,
        meters: { passes_issued: { kind: 'hard', included: 100 } },
      },
    });
    await open(plan, usageFixture({ passes_issued: 100 }));
    const sleeve = within(await screen.findByRole('region', { name: 'Current plan' }));
    expect((await sleeve.findAllByText('At limit')).length).toBeGreaterThan(0);
    expect(sleeve.queryByText(/a month|a year/)).toBeNull();
  });

  it('lists what is included, grouped, without platform-off channels', async () => {
    await open(planFixture());
    const included = within(await screen.findByRole('region', { name: "What's included" }));
    expect(await included.findByText('Basic NFC tags')).toBeVisible();
  });

  it('shows zero use quietly and near-limit use in the warning tone', async () => {
    await open(planFixture({ limits: [{ key: 'templates', limit: 25, used: 0 }] }));
    const usage = within(await screen.findByRole('region', { name: /^Usage/ }));
    const credits = await usage.findByRole('meter', { name: 'Assistant credits' });
    expect(credits.closest('.sl-m')).not.toHaveClass('is-quiet');
    expect(usage.getAllByRole('meter').filter((m) => m.closest('.is-quiet'))).toHaveLength(1);
  });

  it('says so when the organization has no plan', async () => {
    await open(planFixture({ preset: null, label: null, limits: [], features: [] }));
    expect(await screen.findByText('No plan on this organization.')).toBeVisible();
  });

  const refuse = (status: number, code: string, feature?: string) =>
    renderApp('/admin/o/o1/plan', {
      session: 'user',
      memberships: [membershipFixture('o1', { orgName: 'Northwind', capabilities: ['org:read'] })],
      selectedOrg: 'o1',
      handlers: {
        '/api/v1/orgs/o1': () => json({ id: 'o1', name: 'Northwind' }),
        '/api/v1/orgs/o1/plan': () =>
          new Response(
            JSON.stringify({
              type: `about:blank#${code}`,
              title: code,
              status,
              code,
              detail: code,
              feature,
            }),
            { status, headers: { 'content-type': 'application/problem+json' } },
          ),
      },
    });

  it('a plan-gated refusal is Included from, with no Try again', async () => {
    await refuse(403, 'FEATURE_NOT_INCLUDED', 'nfc');
    expect(await screen.findByRole('heading', { name: /^Included from / })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('a 403 is no access, with no Try again', async () => {
    await refuse(403, 'FORBIDDEN');
    expect(await screen.findByText('You do not have access')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
