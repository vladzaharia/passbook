import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json, problem } from '@/web/lib/test-utils.tsx';

export const user = {
  id: 'u2',
  name: 'Ada Lovelace',
  primaryEmail: 'ada@example.com',
  status: 'active',
  lastRoles: ['user'],
  createdAt: 1,
  lastLoginAt: 1,
  passCount: 0,
  signInMethods: ['oidc'],
};
export const created = {
  id: 'i1',
  email: 'new@example.com',
  name: null,
  groups: [],
  developer: true,
  support: false,
  platformAdmin: false,
  personal: true,
  org: null,
  orgs: [],
  platformAdmin: false,
  state: 'pending',
  createdAt: 1,
  expiresAt: 2,
  acceptedAt: null,
  revokedAt: null,
  createdBy: { kind: 'user', id: 'u1', name: null },
};
const status = (connected: boolean, mode = 'live') => ({
  connected,
  state: connected ? 'ok' : 'absent',
  transport: 'service_binding',
  layout: 'v2',
  origin: null,
  setupBlock: [],
  issues: [],
  signup: null,
  client: null,
  mode,
  frozen: false,
  keyExpiresAt: null,
  problems: [],
  budget: {},
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
  protectedMembers: true,
});
const org = (id: string, name: string, personal = false) => ({
  id,
  slug: id,
  name,
  status: 'active',
  personal,
  defaultIdentityId: null,
  branding: {},
  createdAt: 1,
  updatedAt: 1,
  counts: { passes: 0, templates: 0, connections: 0, apiKeys: 0, members: 1 },
  countsCapped: false,
});
export const platformOrgs = [
  org('acme', 'Acme'),
  org('mine', 'Admin Personal', true),
  org('zeta', 'Zeta Gym'),
];
export const catalog = {
  version: 1,
  currency: 'USD',
  plans: ['starter', 'standard', 'developer', 'legacy', 'personal'].map((id) => ({
    id,
    name: id,
    rank: 1,
    monthlyMinor: 0,
    annualMinor: 0,
    sellable: !['developer', 'legacy', 'personal'].includes(id),
    quoted: false,
    billable: id !== 'legacy',
    iconKey: null,
    meters: null,
  })),
  addons: [],
  eventPass: {
    sizes: [],
    doorDays: 1,
    plans: [],
    doorFeaturesOf: 'standard',
    discountable: false,
    annual: false,
    iconKey: 'event',
  },
  groups: [],
  rows: [],
  terms: {
    overageCap: { default: 'next_plan_price', alertsPct: [] },
    discountClass: { pct: 0, onPlan: true, onAddons: true, onExtras: false, withAnnual: false },
    hold: { months: 1, undoDays: 1 },
  },
};
export const presets = ['starter', 'standard', 'developer', 'legacy'].map((preset) => ({
  preset,
  label: preset[0]?.toUpperCase() + preset.slice(1),
  revision: 1,
  updatedAt: 1,
  orgCount: 0,
  pendingOrgs: 0,
  values: {},
}));
export const planOf = (members: number, limit: number | null) => ({
  orgId: 'acme',
  preset: 'standard',
  label: 'Standard',
  limits: [{ key: 'members', limit, used: members }],
  meters: [],
  features: [],
  footer: 'full',
  rateTier: null,
  subscription: null,
});
export const handlers = (
  connected: boolean,
  extra: Record<string, unknown> = {},
  mode = 'live',
) => ({
  session: 'admin' as const,
  handlers: {
    '/api/v1/users': () => json({ items: [user], nextCursor: null }),
    '/api/v1/platform/idp': () =>
      connected ? json(status(true, mode)) : problem(503, 'IDP_UNAVAILABLE', 'Not connected.'),
    '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
    '/api/v1/platform/entitlement-presets': () => json({ presets }),
    '/api/v1/orgs': (u: URL) => {
      const q = u.searchParams.get('q')?.toLowerCase();
      return json({
        items: platformOrgs.filter((o) => !q || o.name.toLowerCase().includes(q)),
        nextCursor: null,
      });
    },
    '/api/v1/catalog': () => json(catalog),
    '/api/v1/platform/orgs/acme/plan': () => json(planOf(1, 5)),
    ...extra,
  } as never,
});

export async function open() {
  const ui = userEvent.setup();
  await ui.click(await screen.findByRole('button', { name: 'New user' }));
  const dialog = await screen.findByRole('dialog', { name: 'New user' });
  return { ui, dialog };
}
export const next = (ui: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  ui.click(within(dialog).getByRole('button', { name: 'Next' }));

type Ui = ReturnType<typeof userEvent.setup>;

/** Email typed, then on the Access step. */
export async function toAccess(ui: Ui, dialog: HTMLElement) {
  await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
  await next(ui, dialog);
}

/** Ticks roles by name and moves past Access. */
export async function pickRoles(ui: Ui, dialog: HTMLElement, ...names: string[]) {
  for (const name of names) await ui.click(within(dialog).getByRole('checkbox', { name }));
  await next(ui, dialog);
}

/** Existing organization chosen from the picker. */
export async function chooseOrg(ui: Ui, dialog: HTMLElement, name: string) {
  await ui.click(within(dialog).getByRole('combobox', { name: /Organization/ }));
  await ui.click(await screen.findByRole('option', { name }));
}

export const sendOk = (bodies: unknown[], keys: (string | null)[] = []) => ({
  '/api/v1/platform/invitations': (_u: URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    return json({ ...created, link: 'https://wallet.test/invite#p_secret' }, 201);
  },
});
