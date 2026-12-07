import { cleanup, screen, waitFor, within } from '@testing-library/react';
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
import { catalogHandlers } from './catalog-fixtures.ts';

const PLATFORM = '/api/v1/platform/orgs/o1';

const state = (preset: EntitlementPreset, revision = 3, mark?: string): OrgEntitlementsDto => {
  const base = presetValues(preset);
  return {
    orgId: 'o1',
    preset,
    presetLabel: PRESET_LABEL[preset],
    revision,
    updatedAt: 1_700_000_000_000,
    items: ENTITLEMENT_KEYS.map((key) => ({
      key,
      value: key === 'api.keys' ? 5 : key === 'brand.mark' && mark ? mark : base[key],
      presetValue: base[key],
      source: key === 'api.keys' || (key === 'brand.mark' && mark) ? 'override' : 'preset',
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

const VERSIONS = '/api/v1/platform/catalog/versions';
const catalogOverride = (mode: { fail: boolean } | 'loading' | undefined) => {
  if (!mode) return {};
  if (mode === 'loading') return { [VERSIONS]: () => new Promise<Response>(() => {}) };
  const ok = catalogHandlers()[VERSIONS];
  return {
    [VERSIONS]: () => (mode.fail ? problem(500, 'INTERNAL', 'Failed.') : ok()),
  };
};

function open(
  opts: {
    plan?: Promise<OrgPlanDto> | OrgPlanDto;
    refuse?: Response;
    mark?: string;
    put?: (body: { preset: EntitlementPreset }) => Response | undefined;
    conflictEqual?: boolean;
    from?: EntitlementPreset;
    /** The catalog version list: refused until `fix()`, or never answered. */
    catalog?: { fail: boolean } | 'loading';
    /** The org's features: never answered, or refused. */
    features?: 'loading' | 'fail';
  } = {},
): Calls {
  const calls: Calls = { posts: [], puts: [], planReads: 0 };
  let current = state(opts.from ?? 'trial', 3, opts.mark);
  let refuse = opts.refuse;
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
        return (async () => json(await plan))();
      },
      [`${PLATFORM}/usage`]: () => json(usageFixture()),
      [`${PLATFORM}/usage/daily`]: () => json(dailyFixture()),
      [`${PLATFORM}/billing/plan`]: (_url, init) => {
        calls.posts.push(JSON.parse(String(init?.body)));
        const out = refuse ?? json(billing);
        refuse = undefined;
        return out;
      },
      ...catalogHandlers(),
      ...catalogOverride(opts.catalog),
      [`${PLATFORM}/entitlements`]: (_url, init) => {
        if (init?.method !== 'PUT') {
          if (opts.features === 'loading') return new Promise<Response>(() => {});
          if (opts.features === 'fail') return problem(500, 'INTERNAL', 'Failed.');
          return json(current);
        }
        const body = JSON.parse(String(init.body)) as { preset: EntitlementPreset };
        calls.puts.push(body);
        const failed = opts.put?.(body);
        if (failed) return failed;
        current = state(body.preset, current.revision + 1);
        if (opts.conflictEqual)
          return problem(409, 'ENTITLEMENTS_CHANGED', 'The features changed. Reload and retry.');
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

  it('says what billing does above the feature changes', async () => {
    const user = userEvent.setup();
    open();
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    expect(
      confirm.getByText('Billing moves to Season Pass, $149.00/month, from today.'),
    ).toBeVisible();
  });

  it('says billing stops for an unbilled plan and posts it', async () => {
    const user = userEvent.setup();
    const calls = open({ from: 'standard' });
    const confirm = await apply(user, /Stub/, 'Apply Stub');
    expect(confirm.getByText('Billing stops.')).toBeVisible();
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.posts).toEqual([{ plan: 'trial', interval: 'month' }]);
  });

  it('says nothing about billing when there is no subscription', async () => {
    const user = userEvent.setup();
    open({ plan: planFixture({ subscription: null }) });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    expect(confirm.queryByText(/Billing/)).toBeNull();
  });

  it('uses the other interval when the target has no price for the current one', async () => {
    const user = userEvent.setup();
    const sub = planFixture().subscription;
    const calls = open({
      plan: planFixture({ subscription: sub && { ...sub, interval: 'year' } }),
    });
    const confirm = await apply(user, /Admit One/, 'Apply Admit One');
    expect(
      confirm.getByText('Billing moves to Admit One, $49.00/month, from today.'),
    ).toBeVisible();
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.posts).toEqual([{ plan: 'starter', interval: 'month' }]);
  });

  it('refuses a plan priced by quote before any write', async () => {
    const user = userEvent.setup();
    const calls = open();
    const confirm = await apply(user, /Enterprise/, 'Apply Enterprise');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    expect(await confirm.findByRole('alert')).toHaveTextContent(
      'Enterprise is priced by quote. Send a quote first.',
    );
    expect(calls.posts).toHaveLength(0);
    expect(calls.puts).toHaveLength(0);
  });

  it('refuses Admit One with the footer off before any write', async () => {
    const user = userEvent.setup();
    const calls = open({ mark: 'none' });
    const confirm = await apply(user, /Admit One/, 'Apply Admit One');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    expect(await confirm.findByRole('alert')).toHaveTextContent(
      'Admit One keeps the PassBook footer. Remove the PassBook footer override first.',
    );
    expect(calls.posts).toHaveLength(0);
    expect(calls.puts).toHaveLength(0);
  });

  it('says the subscription moved when the features are refused, and retries the features only', async () => {
    const user = userEvent.setup();
    let fail = true;
    const calls = open({
      put: () => {
        if (!fail) return undefined;
        fail = false;
        return problem(422, 'VALIDATION_FAILED', 'That value is not allowed.');
      },
    });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    expect(await confirm.findByRole('alert')).toHaveTextContent(
      'Subscription moved to Season Pass. Features not saved: That value is not allowed.',
    );
    await user.click(confirm.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.puts).toHaveLength(2));
    expect(calls.posts).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('counts a conflict that left the target plan in place as done', async () => {
    const user = userEvent.setup();
    const calls = open({ conflictEqual: true });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls.puts).toHaveLength(1);
  });

  it.each([
    ['ORG_PERSONAL', 'A personal organization stays on its plan.'],
    [
      'PLAN_ORG_KIND_MISMATCH',
      'That plan does not fit this organization type. Choose another plan.',
    ],
  ])('shows the %s refusal and writes no features', async (code, sentence) => {
    const user = userEvent.setup();
    const calls = open({ refuse: problem(409, code, sentence) });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    expect(await confirm.findByRole('alert')).toHaveTextContent(sentence);
    expect(calls.puts).toHaveLength(0);
  });

  it('moves billing on the second try after a step-up, then saves the features', async () => {
    const user = userEvent.setup();
    const calls = open({ refuse: problem(403, 'STEP_UP_REQUIRED', 'Sign in again to continue.') });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(pendingStepUp()).not.toBeNull());
    dismissStepUp();
    await user.click(await confirm.findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.posts).toHaveLength(2);
  });

  it('keeps Change plan unavailable while the plan loads', async () => {
    open({ plan: new Promise<OrgPlanDto>(() => {}) });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeDisabled();
  });

  it('posts again after a closed dialog when the feature write had failed', async () => {
    const user = userEvent.setup();
    let fail = true;
    const calls = open({
      put: () => {
        if (!fail) return undefined;
        fail = false;
        return problem(422, 'VALIDATION_FAILED', 'That value is not allowed.');
      },
    });
    const confirm = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(confirm.getByRole('button', { name: 'Apply' }));
    await confirm.findByRole('alert');
    await user.click(confirm.getByRole('button', { name: 'Cancel' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Change plan' })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change plan' })).toBeNull());
    const again = await apply(user, /Season Pass/, 'Apply Season Pass');
    await user.click(again.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(calls.puts).toHaveLength(2));
    expect(calls.posts).toHaveLength(2);
  });

  it('keeps Change plan disabled while the features load or when they failed', async () => {
    open({ features: 'loading' });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeDisabled();
    cleanup();
    open({ features: 'fail' });
    expect(await screen.findByRole('button', { name: /Retry|Try again/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Change plan' })).toBeDisabled();
  });

  it('keeps Change plan disabled while the catalog loads', async () => {
    open({ catalog: 'loading' });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Retry|Try again/ })).toBeNull();
  });

  it('shows the catalog failure with Retry beside a disabled Change plan, and Retry re-enables it', async () => {
    const user = userEvent.setup();
    const mode = { fail: true };
    open({ catalog: mode });
    const retry = await screen.findByRole('button', { name: /Retry|Try again/ });
    expect(screen.getByRole('button', { name: 'Change plan' })).toBeDisabled();
    mode.fail = false;
    await user.click(retry);
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeEnabled();
  });
});
