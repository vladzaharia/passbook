import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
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
  pinned: false,
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  ...over,
});
const bob = { userId: 'u3', name: 'Bob Byron', email: 'bob@example.com' };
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
  protectedMembers: true,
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
        { id: 'm1', subject: 'sub-bob', ...bob, source: 'derived', createdAt: NOW },
        {
          id: 'm2',
          subject: 'sub-ext-9999999',
          userId: null,
          name: null,
          email: null,
          source: 'derived',
          createdAt: NOW,
        },
      ],
      nextCursor: null,
    }),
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
        member({ subject: 'sub-ext', ...bob, source: 'polaris_id', createdAt: null }),
        member({
          subject: 'sub-gone',
          userId: 'u4',
          name: 'Cy Cole',
          email: 'cy@example.com',
          pending: true,
        }),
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
          items: [member({ subject: 'sub-ext', ...bob, source: 'polaris_id' })],
          nextCursor: null,
        });
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Actions for Bob Byron' }));
    await ui.click(await screen.findByRole('menuitem', { name: C.confirm }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: C.confirm }));
    await waitFor(() => expect(calls).toEqual(['{"userId":"u3"}']));
  });

  it('removes an external member with group=remove_external', async () => {
    const urls: string[] = [];
    await open({
      [ADMINS]: list([member({ subject: 'sub-ext', ...bob, source: 'polaris_id' })]),
      '/api/v1/users/u3/platform-admin': (u, init) => {
        urls.push(`${init?.method} ${u.search}`);
        return json({ userId: 'u3', platformAdmin: false, group: 'in' });
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Actions for Bob Byron' }));
    await ui.click(await screen.findByRole('menuitem', { name: C.removeExternal }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(urls).toEqual(['DELETE ?group=remove_external']));
  });

  it('removes an account with no PassBook account by its subject, with no Confirm', async () => {
    const calls: string[] = [];
    await open({
      [ADMINS]: list([
        member({
          subject: 'sub-nobody-0001',
          userId: null,
          name: null,
          email: null,
          source: 'polaris_id',
          createdAt: null,
        }),
      ]),
      [`${ADMINS}/sub-nobody-0001`]: (u, init) => {
        calls.push(`${init?.method} ${u.search}`);
        return json({ userId: 'sub-nobody-0001', platformAdmin: false, group: 'none' });
      },
    });
    const admins = await card();
    expect(await within(admins).findByText(C.noAccount)).toHaveAttribute(
      'title',
      'sub-nobody-0001',
    );
    expect(within(admins).queryByText(/sub-nobody/)).toBeNull();
    expect(within(admins).queryByRole('button', { name: C.confirm })).toBeNull();
    const ui = userEvent.setup();
    await ui.click(await within(admins).findByRole('button', { name: C.removeExternal }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls).toEqual(['DELETE ?group=remove_external']));
  });

  it.each([
    [409, 'IDP_ADMIN_TARGET', 'Not allowed for this account.'],
    [429, 'IDP_ADMIN_REVOKE_LIMIT', 'Too many removals. Try again later.'],
  ])('shows the server sentence for %s %s', async (status, code, detail) => {
    await open({
      [ADMINS]: list([member(), member({ subject: 'sub-b', ...bob })]),
      '/api/v1/users/u2/platform-admin': () => problem(status, code, detail),
    });
    const ui = userEvent.setup();
    await ui.click((await screen.findAllByRole('button', { name: C.remove }))[0] as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: C.remove }));
    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it('opens step-up on add and retries the same call once confirmed', async () => {
    const calls: string[] = [];
    await open({
      [ADMINS]: list([]),
      '/api/v1/users': () =>
        json({
          items: [{ id: 'u3', name: 'Bob Byron', primaryEmail: 'bob@example.com' }],
          nextCursor: null,
        }),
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

  it('keeps the toast and closes the dialog after the step-up retry', async () => {
    let n = 0;
    await open({
      [ADMINS]: list([]),
      '/api/v1/users': () =>
        json({
          items: [{ id: 'u3', name: 'Bob Byron', primaryEmail: 'bob@example.com' }],
          nextCursor: null,
        }),
      '/api/v1/users/u3/platform-admin': () =>
        ++n === 1
          ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.')
          : json({ userId: 'u3', platformAdmin: true, group: 'in' }),
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: C.add }));
    const dialog = await screen.findByRole('dialog', { name: C.add });
    await ui.click(within(dialog).getByRole('button', { name: 'Pick user' }));
    await ui.click(within(dialog).getByRole('button', { name: C.makeAdmin }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    expect(await screen.findByText(C.made)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: C.add })).toBeNull());
  });

  it('shows the unavailable sentence when a write gets a 503', async () => {
    await open({
      [ADMINS]: list([member(), member({ subject: 'sub-b', ...bob })]),
      '/api/v1/users/u2/platform-admin': () => problem(503, 'IDP_UNAVAILABLE', C.unavailable),
    });
    const ui = userEvent.setup();
    await ui.click((await screen.findAllByRole('button', { name: C.remove }))[0] as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: C.remove }));
    expect(await screen.findByText(C.unavailable)).toBeInTheDocument();
  });

  it('offers nothing for yourself, the last admin, a pending removal or a pinned admin', async () => {
    await open({
      [ADMINS]: list([
        member({ subject: 'sub-me', userId: 'u1', name: 'Test User', email: 'test@example.com' }),
        member({
          subject: 'sub-pin',
          userId: 'u5',
          name: 'Pia Pin',
          email: 'pia@example.com',
          pinned: true,
        }),
        member({ subject: 'sub-pend', ...bob, source: 'polaris_id', pending: true }),
      ]),
    });
    const admins = await card();
    expect(await within(admins).findByText('Pia Pin')).toBeInTheDocument();
    expect(within(admins).getByText(C.pinnedBadge)).toBeInTheDocument();
    expect(within(admins).queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  it('hides the write controls without protected members', async () => {
    await open({
      '/api/v1/platform/idp': () => json({ ...status, protectedMembers: false }),
      [ADMINS]: list([member(), member({ subject: 'sub-b', ...bob })]),
    });
    const admins = await card();
    expect(await within(admins).findByText('Ada Lovelace')).toBeInTheDocument();
    expect(within(admins).queryByRole('button')).toBeNull();
  });

  it('marks the two groups as managed, with counts and links to their cards', async () => {
    await open({
      [ADMINS]: list([member(), member({ subject: 'sub-b', ...bob })]),
      '/api/v1/settings': () =>
        json({
          items: [],
          oidc: {
            issuer: 'https://id.example.test',
            platformAdminGroup: ['pa'],
            adminGroup: [],
            developerGroup: [],
            userGroup: ['us'],
            platformAdminPinned: 0,
            consoleGroupRequired: false,
          },
        }),
    });
    const table = await screen.findByRole('table', { name: 'Role groups' });
    const link = await within(table).findByRole('link', { name: 'Platform admin' });
    expect(link).toHaveAttribute('href', '#platform-admins');
    expect(within(table).getByRole('link', { name: 'Users' })).toHaveAttribute(
      'href',
      '#users-group',
    );
    expect(screen.queryByText('Not managed here')).toBeNull();
    expect(screen.getAllByText('Managed')).toHaveLength(2);
  });
});
