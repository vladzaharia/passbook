import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SETUP_ITEMS, type SetupItem } from '@/shared/contracts/idp-setup.ts';
import { callOutcome } from '@/shared/copy/idp-page.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';

const status = (over: Record<string, unknown> = {}) => ({
  connected: true,
  state: 'ok',
  transport: 'service_binding',
  layout: 'v2',
  origin: 'https://id.example.test',
  mode: 'live',
  frozen: false,
  keyExpiresAt: null,
  problems: [],
  setupBlock: [],
  issues: [],
  signup: null,
  client: null,
  budget: { snapshot: { day: 4, limit: 30 }, apply_add: { day: 1, limit: 100 } },
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
  protectedMembers: true,
  ...over,
});
const done = (over: Partial<Record<SetupItem['key'], Partial<SetupItem>>> = {}): SetupItem[] =>
  SETUP_ITEMS.map((key) => ({ key, status: 'done' as const, ...over[key] }));
const group = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: 'role',
  name: `passbook_${key}`,
  friendlyName: null,
  members: 3,
  claims: [],
  otherClients: 0,
  flags: [],
  rules: 0,
  manual: 0,
  ...over,
});
const base = (over: Record<string, unknown> = {}) => ({
  '/api/v1/platform/idp': () => json(status(over)),
  '/api/v1/platform/idp/drift': () => json({ items: [], nextCursor: null }),
  '/api/v1/platform/idp/setup': () => json({ mode: 'live', items: done() }),
});

describe('Polaris ID tabs', () => {
  it('reads the sign-up change from the current value to the target', async () => {
    const list = done({
      signup_settings: {
        status: 'needed',
        rows: [{ key: 'allowUserSignups', state: 'needed', from: 'disabled', to: 'withToken' }],
      },
    });
    await renderApp('/admin/platform/polaris-id?tab=setup', {
      session: 'admin',
      handlers: {
        ...base(),
        '/api/v1/platform/idp/setup': () => json({ mode: 'live', items: list }),
      },
    });
    const line = await screen.findByText(/Sign-ups:/);
    expect(line.textContent).toBe('Sign-ups: Off → Invitation only');
  });

  it('says not read yet, not not found, when the binding is unreachable', async () => {
    await renderApp('/admin/platform/polaris-id', {
      session: 'admin',
      handlers: base({ state: 'unreachable', client: null }),
    });
    expect(await screen.findAllByText('Not read yet.')).not.toHaveLength(0);
    expect(screen.queryByText('Not found in Polaris ID.')).not.toBeInTheDocument();
  });

  it('lists role groups with link state and members', async () => {
    await renderApp('/admin/platform/polaris-id?tab=groups', {
      session: 'admin',
      handlers: {
        ...base({
          client: {
            name: 'PassBook',
            id: 'c1',
            restricted: true,
            allowedRoles: ['console'],
            logo: true,
            callbacks: 1,
          },
        }),
        '/api/v1/platform/idp/groups': () =>
          json({
            items: [
              group('console'),
              group('developer', { flags: ['group_not_found'], members: null }),
              group('sales', { kind: 'custom' }),
            ],
            nextCursor: null,
          }),
        '/api/v1/settings': () => json({ items: [] }),
      },
    });
    const row = (await screen.findByText('passbook_console')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Linked')).toBeInTheDocument();
    const gone = screen.getByText('passbook_developer').closest('tr') as HTMLElement;
    expect(within(gone).getByText('Not linked')).toBeInTheDocument();
    expect(screen.getByText('Custom groups: 1')).toBeInTheDocument();
  });

  it('shows the SCIM state on Sync', async () => {
    await renderApp('/admin/platform/polaris-id?tab=sync', {
      session: 'admin',
      handlers: {
        ...base({ breakerOpen: true }),
        '/api/v1/platform/idp/setup': () =>
          json({ mode: 'live', items: done({ scim_token: { status: 'needed' } }) }),
      },
    });
    expect(await screen.findByText('Not issued')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear breaker' })).toBeInTheDocument();
  });

  it('labels budgets on Activity', async () => {
    await renderApp('/admin/platform/polaris-id?tab=activity', {
      session: 'admin',
      handlers: {
        ...base(),
        '/api/v1/platform/idp/calls': () => json({ items: [], nextCursor: null }),
      },
    });
    expect(await screen.findByText('Group reads')).toBeInTheDocument();
    expect(screen.getByText('4 of 30 today')).toBeInTheDocument();
  });

  it('treats a handled absence as not a failure', () => {
    expect(callOutcome('200')).toBe('ok');
    expect(callOutcome('404')).toBe('absent');
    expect(callOutcome('IDP_DRIFT')).toBe('failed');
    expect(callOutcome(null)).toBe('none');
  });
});
