import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';

vi.mock('@/web/ui/entity-picker.tsx', () => ({
  EntityPicker: ({ onValueChange }: { onValueChange: (id: string) => void }) => (
    <button type="button" onClick={() => onValueChange('u3')}>
      Pick user
    </button>
  ),
}));

afterEach(dismissStepUp);

const NOW = 1_700_000_000_000;
const ADMINS = '/api/v1/platform/idp/groups/platform_admin/members';
const member = (over: Record<string, unknown> = {}) => ({
  subject: 'sub-ada-0001',
  userId: 'u2',
  source: 'passbook',
  createdAt: NOW,
  pending: false,
  ...over,
});
const user = (id: string, name: string) => ({
  id,
  name,
  primaryEmail: `${name.split(' ')[0]?.toLowerCase()}@example.com`,
  status: 'active',
  lastRoles: ['admin'],
  createdAt: NOW,
  lastLoginAt: NOW,
  passCount: 0,
  signInMethods: ['oidc'],
  emails: [],
  identities: [],
  sessions: [],
  passes: [],
  recentAudit: [],
});
const status = {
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
  budget: {},
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
};
const base = {
  '/api/v1/platform/idp': () => json(status),
  '/api/v1/platform/idp/drift': () => json({ items: [], nextCursor: null }),
  '/api/v1/platform/idp/setup': () => json({ mode: 'live', items: [] }),
  '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
  '/api/v1/settings': () => json({ items: [], oidc: {} }),
  '/api/v1/platform/idp/groups/users/members': () =>
    json({
      items: [
        { id: 'm1', subject: 'sub-bob', userId: 'u3', source: 'derived', createdAt: NOW },
        { id: 'm2', subject: 'sub-ext-9999999', userId: null, source: 'derived', createdAt: NOW },
      ],
      nextCursor: null,
    }),
  '/api/v1/users/u2': () => json(user('u2', 'Ada Lovelace')),
  '/api/v1/users/u3': () => json(user('u3', 'Bob Byron')),
};
type Handlers = Record<string, (url: URL, init?: RequestInit) => Response | Promise<Response>>;
const open = (handlers: Handlers) =>
  renderApp('/admin/platform/polaris-id?tab=groups', {
    session: 'admin',
    handlers: { ...base, ...handlers },
  });
const list = (items: unknown[]) => () => json({ items, nextCursor: null });
const card = async () =>
  (await screen.findByRole('heading', { name: 'Platform admins' })).closest(
    'div.relative',
  ) as HTMLElement;

describe('Platform admins and Users on Groups', () => {
  it('lists admins with source and pending, and users read-only', async () => {
    const { container } = await open({
      [ADMINS]: list([
        member(),
        member({ subject: 'sub-ext', userId: 'u3', source: 'polaris_id', createdAt: null }),
        member({ subject: 'sub-gone', userId: 'u4', pending: true }),
      ]),
    });
    const admins = await card();
    expect(await within(admins).findByText('Ada Lovelace')).toBeInTheDocument();
    expect(within(admins).getByText('Added in Polaris ID')).toBeInTheDocument();
    expect(within(admins).getByText('Removal pending')).toBeInTheDocument();
    const users = (await screen.findByRole('heading', { name: 'Users' })).closest(
      'div.relative',
    ) as HTMLElement;
    expect(await within(users).findByText('Bob Byron')).toBeInTheDocument();
    expect(within(users).queryByRole('button')).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('shows the error when the group cannot be read', async () => {
    await open({ [ADMINS]: () => problem(503, 'IDP_UNAVAILABLE', 'Polaris ID did not answer.') });
    const admins = await card();
    expect(await within(admins).findByRole('alert')).toHaveTextContent('Temporarily unavailable');
    expect(within(admins).queryByRole('list')).toBeNull();
  });

  it('confirms a Polaris ID member without touching Polaris ID', async () => {
    const calls: string[] = [];
    await open({
      [ADMINS]: (_u, init) => {
        if (init?.method === 'POST') {
          calls.push(String(init.body));
          return json({ userId: 'u3', platformAdmin: true, group: 'in' });
        }
        return json({
          items: [member({ subject: 'sub-ext', userId: 'u3', source: 'polaris_id' })],
          nextCursor: null,
        });
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Actions for Bob Byron' }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Confirm' }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Make admin' }));
    await waitFor(() => expect(calls).toEqual(['{"userId":"u3"}']));
  });

  it('removes an external member with group=remove_external', async () => {
    const urls: string[] = [];
    await open({
      [ADMINS]: list([member({ subject: 'sub-ext', userId: 'u3', source: 'polaris_id' })]),
      '/api/v1/users/u3/platform-admin': (u, init) => {
        urls.push(`${init?.method} ${u.search}`);
        return json({ userId: 'u3', platformAdmin: false, group: 'in' });
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Actions for Bob Byron' }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Remove in Polaris ID' }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(urls).toEqual(['DELETE ?group=remove_external']));
  });

  it.each([
    [409, 'IDP_ADMIN_LAST', 'Keep at least one platform admin.'],
    [409, 'IDP_ADMIN_PENDING_REMOVAL', 'A removal is still owed. Try again later.'],
    [429, 'IDP_ADMIN_REVOKE_LIMIT', 'Three removals an hour. Try again later.'],
  ])('shows the server sentence for %s %s', async (status, code, detail) => {
    await open({
      [ADMINS]: list([member()]),
      '/api/v1/users/u2/platform-admin': () => problem(status, code, detail),
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it('opens step-up on add and retries the same call once confirmed', async () => {
    const calls: string[] = [];
    await open({
      [ADMINS]: list([]),
      '/api/v1/users': () => json({ items: [user('u3', 'Bob Byron')], nextCursor: null }),
      '/api/v1/users/u3/platform-admin': () => {
        calls.push('post');
        return calls.length === 1
          ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.')
          : json({ userId: 'u3', platformAdmin: true, group: 'in' });
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Add admin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add admin' });
    await ui.click(within(dialog).getByRole('button', { name: 'Pick user' }));
    await ui.click(within(dialog).getByRole('button', { name: 'Make admin' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(stepUpState().label).toBe(STEP_UP_ACTIONS.grantAdmin.label);
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    await waitFor(() => expect(calls).toEqual(['post', 'post']));
  });
});
