import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import {
  ENTITLEMENT_KEYS,
  ENTITLEMENT_PRESETS,
  type EntitlementPreset,
  presetValues,
} from '@/shared/contracts/entitlements.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { dailyFixture, planFixture, usageFixture } from '@/web/admin/plan/plan-fixtures.ts';
import { dismissStepUp, pendingStepUp } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';

const PLATFORM = '/api/v1/platform/orgs/o1';

const state = (preset: EntitlementPreset, revision = 3): OrgEntitlementsDto => {
  const base = presetValues(preset);
  return {
    orgId: 'o1',
    preset,
    presetLabel: PRESET_LABEL[preset],
    revision,
    updatedAt: 1_700_000_000_000,
    items: ENTITLEMENT_KEYS.map((key) => ({
      key,
      value: key === 'api.keys' ? 5 : base[key],
      presetValue: base[key],
      source: key === 'api.keys' ? 'override' : 'preset',
      note: null,
      expiresAt: null,
    })),
    presets: ENTITLEMENT_PRESETS.filter((p) => p !== 'developer').map((p) => ({
      preset: p,
      label: PRESET_LABEL[p],
      orgCount: 1,
      values: presetValues(p),
    })),
  };
};

const billing = {
  orgId: 'o1',
  payerOrgId: null,
  billable: true,
  timeZone: 'America/Los_Angeles',
  subscription: null,
  purchases: [],
};

interface Calls {
  posts: Record<string, unknown>[];
  puts: Record<string, unknown>[];
  planReads: number;
}

function open(opts: { plan?: OrgPlanDto; refuse?: Response } = {}): Calls {
  const calls: Calls = { posts: [], puts: [], planReads: 0 };
  let current = state('trial');
  const plan = opts.plan ?? planFixture();
  void renderApp('/admin/platform/orgs/o1?tab=plan', {
    session: 'admin',
    handlers: {
      '/api/v1/orgs/o1': () =>
        json({
          id: 'o1',
          slug: 'acme',
          name: 'Acme Gym',
          status: 'active',
          createdAt: 1_700_000_000_000,
          counts: { passes: 1, templates: 1, connections: 1, apiKeys: 1 },
          countsCapped: false,
        }),
      [`${PLATFORM}/plan`]: () => {
        calls.planReads += 1;
        return json(plan);
      },
      [`${PLATFORM}/usage`]: () => json(usageFixture()),
      [`${PLATFORM}/usage/daily`]: () => json(dailyFixture()),
      [`${PLATFORM}/billing/plan`]: (_url, init) => {
        calls.posts.push(JSON.parse(String(init?.body)));
        return opts.refuse ?? json(billing);
      },
      [`${PLATFORM}/entitlements`]: (_url, init) => {
        if (init?.method !== 'PUT') return json(current);
        const body = JSON.parse(String(init.body)) as { preset: EntitlementPreset };
        calls.puts.push(body);
        current = state(body.preset, current.revision + 1);
        return json(current);
      },
    },
  });
  return calls;
}

const apply = async (user: ReturnType<typeof userEvent.setup>, name: RegExp, button: string) => {
  await user.click(await screen.findByRole('button', { name: 'Change plan' }));
  const dialog = await screen.findByRole('dialog', { name: 'Change plan' });
  await user.click(within(dialog).getByRole('radio', { name }));
  await user.click(within(dialog).getByRole('button', { name: button }));
  return within(await screen.findByRole('alertdialog'));
};

afterEach(() => dismissStepUp());

describe('Change plan', () => {
  it('moves the subscription on its interval, then the feature set with the overrides, then refetches', async () => {
    const user = userEvent.setup();
    const calls = open();
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await waitFor(() => expect(calls.planReads).toBe(1));
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.posts).toEqual([{ plan: 'standard', interval: 'month' }]);
    expect(calls.puts[0]).toMatchObject({
      preset: 'standard',
      overrides: { 'api.keys': { value: 5 } },
    });
    await waitFor(() => expect(calls.planReads).toBeGreaterThan(1));
  });

  it('saves only the feature set when the org has no subscription', async () => {
    const user = userEvent.setup();
    const calls = open({ plan: planFixture({ subscription: null }) });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.posts).toHaveLength(0);
    expect(calls.puts[0]).toMatchObject({
      preset: 'standard',
      overrides: { 'api.keys': { value: 5 } },
    });
  });

  it('asks to confirm it is you on a step-up and saves nothing more', async () => {
    const user = userEvent.setup();
    const calls = open({
      refuse: problem(403, 'STEP_UP_REQUIRED', 'Sign in again to continue.'),
    });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.posts).toHaveLength(1));
    await waitFor(() => expect(pendingStepUp()).not.toBeNull());
    expect(calls.puts).toHaveLength(0);
  });

  it('shows a refusal in the confirm and leaves the plan alone', async () => {
    const user = userEvent.setup();
    const calls = open({
      refuse: problem(409, 'BILLING_CHANGED', 'The plan changed. Reload and retry.'),
    });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('The plan changed. Reload and retry.')).toBeVisible();
    expect(calls.puts).toHaveLength(0);
  });
});
