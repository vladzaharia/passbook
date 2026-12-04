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
  personal: true,
  org: null,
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
    '/api/v1/platform/entitlement-presets': () => json({ presets: [] }),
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
