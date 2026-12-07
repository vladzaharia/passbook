import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import {
  ENTITLEMENT_KEYS,
  ENTITLEMENT_PRESETS,
  type EntitlementKey,
  type EntitlementPreset,
  type EntitlementValue,
  presetValues,
} from '@/shared/contracts/entitlements.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { dailyFixture, planFixture, usageFixture } from '@/web/admin/plan/plan-fixtures.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { catalogHandlers } from './catalog-fixtures.ts';

const PATH = '/api/v1/platform/orgs/o1/entitlements';
const LABEL = PRESET_LABEL;
const COUNTS = {
  legacy: 4,
  trial: 1,
  starter: 2,
  standard: 7,
  business: 2,
  premium: 3,
  enterprise: 1,
  developer: 0,
  personal: 0,
} as const;

type Override = { value: EntitlementValue; note?: string | null; expiresAt?: number | null };

function state(
  preset: EntitlementPreset = 'legacy',
  overrides: Partial<Record<EntitlementKey, Override>> = {},
  revision = 3,
): OrgEntitlementsDto {
  const base = presetValues(preset);
  return {
    orgId: 'o1',
    preset,
    presetLabel: LABEL[preset],
    revision,
    updatedAt: 1_700_000_000_000,
    items: ENTITLEMENT_KEYS.map((key) => {
      const o = overrides[key];
      return {
        key,
        value: o ? o.value : base[key],
        presetValue: base[key],
        source: o ? 'override' : 'preset',
        note: o?.note ?? null,
        expiresAt: o?.expiresAt ?? null,
      };
    }),
    // The developer and personal presets belong to their own orgs only; the server lists them there alone.
    presets: ENTITLEMENT_PRESETS.filter((p) => p !== 'developer' && p !== 'personal').map((p) => ({
      preset: p,
      label: LABEL[p],
      orgCount: COUNTS[p],
      values: presetValues(p),
    })),
  };
}

const org = {
  id: 'o1',
  slug: 'acme',
  name: 'Acme Gym',
  status: 'active',
  createdAt: 1_700_000_000_000,
  counts: { passes: 12, templates: 2, connections: 1, apiKeys: 3 },
  countsCapped: false,
};

const billing = {
  orgId: 'o1',
  payerOrgId: null,
  billable: true,
  timeZone: 'America/Los_Angeles',
  subscription: null,
  purchases: [],
};

interface Server {
  current: OrgEntitlementsDto;
  puts: Record<string, unknown>[];
  /** Bodies posted to the billing plan route. */
  posts?: Record<string, unknown>[];
  conflict?: boolean;
}

const PLATFORM = '/api/v1/platform/orgs/o1';
const platform = (plan: OrgPlanDto = planFixture()) => ({
  ...catalogHandlers(),
  [`${PLATFORM}/plan`]: () => json(plan),
  [`${PLATFORM}/usage`]: () => json(usageFixture()),
  [`${PLATFORM}/usage/daily`]: () => json(dailyFixture()),
});

function open(server: Server, plan?: OrgPlanDto) {
  return renderApp('/admin/platform/orgs/o1?tab=plan', {
    session: 'admin',
    handlers: {
      '/api/v1/orgs/o1': () => json(org),
      ...platform(plan),
      [`${PLATFORM}/billing/plan`]: (_url, init) => {
        server.posts?.push(JSON.parse(String(init?.body)));
        return json(billing);
      },
      [PATH]: (_url, init) => {
        if (init?.method !== 'PUT') return json(server.current);
        server.puts.push(JSON.parse(String(init.body)));
        if (server.conflict)
          return problem(409, 'ENTITLEMENTS_CHANGED', 'The features changed. Reload and retry.');
        const body = server.puts.at(-1) as {
          preset: EntitlementPreset;
          overrides: Partial<Record<EntitlementKey, Override>>;
        };
        server.current = state(body.preset, body.overrides, server.current.revision + 1);
        return json(server.current);
      },
    },
  });
}

const gated = () =>
  new Response(
    JSON.stringify({
      type: 'about:blank#FEATURE_NOT_INCLUDED',
      title: 'FEATURE_NOT_INCLUDED',
      status: 403,
      code: 'FEATURE_NOT_INCLUDED',
      detail: 'Not included.',
      feature: ENTITLEMENT_KEYS[0],
    }),
    { status: 403, headers: { 'content-type': 'application/problem+json' } },
  );

const changePlan = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Change plan' }));
  return await screen.findByRole('dialog', { name: 'Change plan' });
};

const addOverride = async (user: ReturnType<typeof userEvent.setup>, feature: string) => {
  await user.click(await screen.findByRole('button', { name: 'Add override' }));
  await user.type(await screen.findByRole('combobox', { name: 'Find a feature' }), feature);
  await user.click(screen.getByRole('option', { name: new RegExp(feature) }));
};

describe('Plan tab', () => {
  it('leads with the plan ticket, then what changed, then the features by area', async () => {
    const server: Server = {
      current: state('trial', {
        print: { value: 1, note: 'Pilot with Northwind', expiresAt: 4_000_000_000_000 },
      }),
      puts: [],
    };
    await open(server);
    expect(await screen.findByRole('tab', { name: 'Plan', selected: true })).toBeVisible();
    const changed = (await screen.findByRole('heading', { name: /Changed for this org/ })).closest(
      'div',
    ) as HTMLElement;
    expect(within(changed).getByText('1')).toBeVisible();
    const row = screen
      .getByRole('list', { name: 'Changed for this org' })
      .querySelector('[data-row-id="print"]') as HTMLElement;
    expect(within(row).getByText('Override')).toBeVisible();
    expect(within(row).getByText(/Pilot with Northwind · Until /)).toBeVisible();
    expect(screen.getByRole('heading', { name: /Everything included/ })).toBeVisible();
    expect(screen.queryByRole('radio', { name: /Stub/ })).toBeNull();
  });

  it('says nothing changed when the org has no overrides', async () => {
    await open({ current: state('standard'), puts: [] });
    expect(await screen.findByText('Nothing changed for this org.')).toBeVisible();
  });

  it('keeps the ticket read-only', async () => {
    await open({ current: state('standard'), puts: [] });
    const sleeve = (await screen.findByRole('region', { name: 'Current plan' })) as HTMLElement;
    expect(within(sleeve).queryAllByRole('button')).toHaveLength(0);
    expect(within(sleeve).queryAllByRole('link')).toHaveLength(0);
  });

  it('shows the catalog version, interval, start day and the audit link in the aside', async () => {
    await open({ current: state('standard'), puts: [] });
    const aside = await screen.findByRole('complementary', { name: 'Summary' });
    expect(await within(aside).findByText('v1')).toBeVisible();
    expect(within(aside).getByText('Monthly')).toBeVisible();
    expect(within(aside).getByText('Sep 1, 2026')).toBeVisible();
    expect(within(aside).queryByText('Billed as')).toBeNull();
    expect(within(aside).getByRole('link', { name: 'Audit log' })).toHaveAttribute(
      'href',
      expect.stringContaining('filterOrgId=o1'),
    );
  });

  it('shows a mismatch row only when the billed plan differs from the preset', async () => {
    await open({ current: state('trial'), puts: [] });
    const aside = await screen.findByRole('complementary', { name: 'Summary' });
    expect(await within(aside).findByText('Billed as')).toBeVisible();
    expect(within(aside).getByText('Season Pass')).toBeVisible();
  });

  it('shows what a plan changes before anything is saved, then asks and saves with the revision', async () => {
    const user = userEvent.setup();
    const server: Server = { current: state('legacy'), puts: [] };
    await open(server);
    const dialog = await changePlan(user);
    await user.click(within(dialog).getByRole('radio', { name: /Stub/ }));
    expect(within(dialog).getByText('Stub instead of Unlimited')).toBeVisible();
    expect(
      within(within(dialog).getByRole('list', { name: 'Impact' })).getByText(/turn off/),
    ).toBeVisible();
    expect(server.puts).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Apply Stub' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByRole('heading', { name: 'Apply Stub to Acme Gym?' })).toBeVisible();
    expect(within(confirm).getByText(/Nothing is deleted\./)).toBeVisible();
    expect(server.puts).toHaveLength(0);

    await user.click(within(confirm).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({ expectedRevision: 3, preset: 'trial', overrides: {} });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change plan' })).toBeNull());
  });

  it('cancels a pick without saving, and keeps overrides on the way through', async () => {
    const user = userEvent.setup();
    const server: Server = {
      current: state('legacy', { 'api.keys': { value: 5, note: null } }),
      puts: [],
    };
    await open(server);
    let dialog = await changePlan(user);
    await user.click(within(dialog).getByRole('radio', { name: /Season Pass/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Change plan' })).toBeNull();
    expect(server.puts).toHaveLength(0);

    dialog = await changePlan(user);
    expect(within(dialog).getByRole('radio', { name: 'Unlimited' })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Apply plan' })).toBeDisabled();
    await user.click(within(dialog).getByRole('radio', { name: /Season Pass/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Apply Season Pass' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Apply' }),
    );
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toMatchObject({
      preset: 'standard',
      overrides: { 'api.keys': { value: 5, note: null, expiresAt: null } },
    });
  });

  it('overrides one feature through the picker with a note, shows the impact and saves after the confirm', async () => {
    const user = userEvent.setup();
    const server: Server = { current: state('trial'), puts: [] };
    await open(server);
    await addOverride(user, 'PassPrint');
    const form = await screen.findByRole('dialog', { name: 'Override PassPrint' });
    await user.click(within(form).getByRole('radio', { name: 'On' }));
    await user.type(within(form).getByLabelText('Note'), 'Pilot with Northwind');
    await user.click(within(form).getByRole('button', { name: 'Continue' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByRole('heading', { name: 'Override PassPrint?' })).toBeVisible();
    expect(within(confirm).getByText('Changes 1 feature: 1 turns on.')).toBeVisible();
    expect(server.puts).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Override' }));
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({
      expectedRevision: 3,
      preset: 'trial',
      overrides: { print: { value: 1, note: 'Pilot with Northwind', expiresAt: null } },
    });
    const list = await screen.findByRole('list', { name: 'Changed for this org' });
    expect(await within(list).findByText('Override')).toBeVisible();
  });

  it('reaches Override from a row of the full list', async () => {
    const user = userEvent.setup();
    await open({ current: state('trial'), puts: [] });
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    await user.click(screen.getByRole('button', { name: 'Override PassPrint' }));
    expect(await screen.findByRole('dialog', { name: 'Override PassPrint' })).toBeVisible();
  });

  it('sets a limit, and refuses one that is not a number', async () => {
    const user = userEvent.setup();
    const server: Server = { current: state('standard'), puts: [] };
    await open(server);
    await addOverride(user, 'Members');
    const form = await screen.findByRole('dialog', { name: 'Override Members' });
    const field = within(form).getByLabelText('Limit');
    await user.clear(field);
    await user.click(within(form).getByRole('button', { name: 'Continue' }));
    expect(await within(form).findByText('Enter a whole number, 0 or more.')).toBeVisible();
    await user.type(field, '2');
    await user.click(within(form).getByRole('button', { name: 'Continue' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/1 lowered/)).toBeVisible();
    await user.click(within(confirm).getByRole('button', { name: 'Override' }));
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toMatchObject({ overrides: { members: { value: 2 } } });
  });

  it('resets an override from the Changed card after a confirm and sends the rest unchanged', async () => {
    const user = userEvent.setup();
    const server: Server = {
      current: state('trial', { print: { value: 1 }, 'api.keys': { value: 5 } }),
      puts: [],
    };
    await open(server);
    await user.click(await screen.findByRole('button', { name: 'Reset PassPrint' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(
      within(confirm).getByRole('heading', { name: 'Reset PassPrint to Stub?' }),
    ).toBeVisible();
    expect(within(confirm).getByText(/1 turns off/)).toBeVisible();
    await user.click(within(confirm).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({
      expectedRevision: 3,
      preset: 'trial',
      overrides: { 'api.keys': { value: 5, note: null, expiresAt: null } },
    });
  });

  it('leaves an expired override out of the payload, for an add and for a plan change', async () => {
    const user = userEvent.setup();
    const past = Date.now() - 60_000;
    const server: Server = {
      current: state('trial', { print: { value: 1, expiresAt: past }, 'api.keys': { value: 5 } }),
      puts: [],
    };
    await open(server);
    await addOverride(user, 'Members');
    const form = await screen.findByRole('dialog', { name: 'Override Members' });
    const field = within(form).getByLabelText('Limit');
    await user.clear(field);
    await user.type(field, '2');
    await user.click(within(form).getByRole('button', { name: 'Continue' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Override' }),
    );
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(Object.keys((server.puts[0] as { overrides: object }).overrides).sort()).toEqual([
      'api.keys',
      'members',
    ]);

    server.current = state(
      'trial',
      { print: { value: 1, expiresAt: past }, 'api.keys': { value: 5 } },
      9,
    );
    await user.click(await screen.findByRole('button', { name: 'Change plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change plan' });
    await user.click(within(dialog).getByRole('radio', { name: /Season Pass/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Apply Season Pass' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Apply' }),
    );
    await waitFor(() => expect(server.puts).toHaveLength(2));
    expect(server.puts[1]).toEqual({
      expectedRevision: 4,
      preset: 'standard',
      overrides: {
        'api.keys': { value: 5, note: null, expiresAt: null },
        members: { value: 2, note: null, expiresAt: null },
      },
    });
  });

  it('resets with an expired override present and sends only the live ones', async () => {
    const user = userEvent.setup();
    const past = Date.now() - 60_000;
    const server: Server = {
      current: state('trial', {
        print: { value: 1 },
        'api.keys': { value: 5 },
        members: { value: 2, expiresAt: past },
      }),
      puts: [],
    };
    await open(server);
    await user.click(await screen.findByRole('button', { name: 'Reset PassPrint' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset' }),
    );
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({
      expectedRevision: 3,
      preset: 'trial',
      overrides: { 'api.keys': { value: 5, note: null, expiresAt: null } },
    });
  });

  it('opens the override form from Edit on the Changed card', async () => {
    const user = userEvent.setup();
    await open({ current: state('trial', { print: { value: 1 } }), puts: [] });
    await user.click(await screen.findByRole('button', { name: 'Edit PassPrint' }));
    expect(await screen.findByRole('dialog', { name: 'Override PassPrint' })).toBeVisible();
  });

  it('disables the Changed card controls while a save is pending', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const server: Server = { current: state('trial', { print: { value: 1 } }), puts: [] };
    await renderApp('/admin/platform/orgs/o1?tab=plan', {
      session: 'admin',
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        ...platform(),
        [PATH]: async (_url, init) => {
          if (init?.method !== 'PUT') return json(server.current);
          await gate;
          return json(server.current);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Reset PassPrint' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset' }),
    );
    const hidden = { hidden: true };
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Edit PassPrint', ...hidden })).toBeDisabled(),
    );
    expect(screen.getByRole('button', { name: 'Reset PassPrint', ...hidden })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add override', ...hidden })).toBeDisabled();
    release();
  });

  it('says so when another save landed first, and reloads the state', async () => {
    const user = userEvent.setup();
    const server: Server = { current: state('legacy'), puts: [], conflict: true };
    await open(server);
    const dialog = await changePlan(user);
    await user.click(within(dialog).getByRole('radio', { name: /Stub/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Apply Stub' }));
    const confirm = await screen.findByRole('alertdialog');
    server.current = state('standard', {}, 4);
    await user.click(within(confirm).getByRole('button', { name: 'Apply' }));
    expect(
      await within(confirm).findByText(
        'Subscription moved to Stub. Features not saved: The features changed. Reload and retry.',
      ),
    ).toBeVisible();
    // The tab reloaded behind the dialogs: Season Pass is stored now, and the pick is measured against it.
    expect((await screen.findAllByText('Stub instead of Season Pass'))[0]).toBeVisible();
  });

  it('shows an error with Retry when the plan cannot be read', async () => {
    await renderApp('/admin/platform/orgs/o1?tab=plan', {
      session: 'admin',
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        [PATH]: () => problem(500, 'INTERNAL', 'Failed.'),
      },
    });
    expect(await screen.findByRole('button', { name: /Retry|Try again/ })).toBeVisible();
  });

  it('shows no access without Try again on a 403', async () => {
    await renderApp('/admin/platform/orgs/o1?tab=plan', {
      session: 'admin',
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        [PATH]: () => problem(403, 'FORBIDDEN', 'No.'),
      },
    });
    expect(await screen.findByText(STATE_COPY.forbidden)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Retry|Try again/ })).toBeNull();
  });

  it('shows Included from, not Try again, for a plan-gated refusal', async () => {
    await renderApp('/admin/platform/orgs/o1?tab=plan', {
      session: 'admin',
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        [PATH]: () => gated(),
      },
    });
    expect(await screen.findByText(/^Included from /)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Retry|Try again/ })).toBeNull();
  });

  it('resolves the legacy features tab to Plan', async () => {
    await renderApp('/admin/platform/orgs/o1?tab=features', {
      session: 'admin',
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        ...platform(),
        [PATH]: () => json(state('standard')),
      },
    });
    expect(await screen.findByRole('tab', { name: 'Plan', selected: true })).toBeVisible();
  });
});

describe('Plan tab without a row', () => {
  it('says no features are set and offers one Apply plan action that creates the row', async () => {
    const user = userEvent.setup();
    const empty: OrgEntitlementsDto = {
      ...state('legacy'),
      preset: null,
      presetLabel: null,
      revision: 0,
      updatedAt: null,
      items: [],
    };
    const server: Server = { current: empty, puts: [] };
    await open(server);
    expect(await screen.findByText('No features set')).toBeVisible();
    const apply = screen.getByRole('button', { name: 'Apply plan' });
    expect(apply).toBeDisabled();
    expect(screen.queryByRole('heading', { name: /Everything included/ })).toBeNull();
    await user.click(screen.getByRole('radio', { name: /Season Pass/ }));
    await user.click(apply);
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Sets its features for the first time.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({ expectedRevision: 0, preset: 'standard', overrides: {} });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeVisible();
  });

  it('opens Change plan from the header on the Plan tab, from the Overview tab', async () => {
    const user = userEvent.setup();
    const server: Server = { current: state('trial'), puts: [] };
    open(server);
    await user.click(await screen.findByRole('tab', { name: 'Overview' }));
    expect(screen.queryByRole('dialog', { name: 'Change plan' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Change plan' }));
    expect(await screen.findByRole('dialog', { name: 'Change plan' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Plan', hidden: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});
