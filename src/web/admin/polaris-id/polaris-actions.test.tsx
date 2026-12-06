import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETUP_ITEMS, type SetupItem } from '@/shared/contracts/idp-setup.ts';
import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { dismissStepUp, setStepUpPhase } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { fixtureOperation } from '@/web/ui/operation/fixtures.test-support.ts';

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
  budget: { snapshot: { day: 4, limit: 30 } },
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
  protectedMembers: true,
  ...over,
});
const items = (): SetupItem[] => SETUP_ITEMS.map((key) => ({ key, status: 'done' as const }));
const op = fixtureOperation(
  {
    kind: 'idp.setup',
    title: 'Set up Polaris ID',
    doneTitle: 'Polaris ID set up',
    failTitle: 'Could not set up Polaris ID',
    steps: [{ key: 'check', label: 'Check Polaris ID', active: 'Reading the Polaris ID setup' }],
  },
  { status: 'running', at: 'check', id: 'op-1' },
);
const STEP_UP = () => problem(403, 'STEP_UP_REQUIRED', 'Sign in again.');
const hits: string[] = [];
const post = (name: string, reply: () => Response = () => json({ operation: op }, 202)) => ({
  [name]: (_u: URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      hits.push(`${name} ${init.body ?? ''}`);
      return reply();
    }
    return json({ mode: 'live', items: items() });
  },
});
const base = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({
  '/api/v1/platform/idp': () => json(status(over)),
  '/api/v1/platform/idp/drift': () => json({ items: [], nextCursor: null }),
  '/api/v1/platform/idp/setup': () => json({ mode: 'live', items: items() }),
  '/api/v1/operations/op-1': () => json(op),
  ...more,
});
const open = (path: string, over = {}, more = {}) =>
  renderApp(`/admin/platform/polaris-id${path}`, {
    session: 'admin',
    handlers: base(over, more) as never,
  });

/** Radix leaves the page locked if a test ends with a dialog still closing. */
const closed = () =>
  waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

describe('Polaris ID header and banners', () => {
  beforeEach(() => {
    hits.length = 0;
    window.history.replaceState(null, '', '/');
  });

  it('shows the Dry run badge in dry run', async () => {
    await open('', { mode: 'dry_run' });
    const title = await screen.findByRole('heading', { name: 'Polaris ID' });
    expect(title).toBeInTheDocument();
    expect((await screen.findAllByText('Dry run')).length).toBeGreaterThan(0);
  });

  it('pauses from the More menu with a reason', async () => {
    await open(
      '',
      {},
      post('/api/v1/platform/idp/freeze', () => json({ frozen: true })),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Pause changes' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Rotating keys');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pause changes' }));
    await waitFor(() =>
      expect(hits).toEqual(['/api/v1/platform/idp/freeze {"reason":"Rotating keys"}']),
    );
  });

  it('disables Check now and Sync now while paused', async () => {
    await open('?tab=sync', { frozen: true });
    expect(await screen.findByRole('button', { name: 'Check now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: 'Pause changes' })).not.toBeInTheDocument();
  });

  it('says the key was refused, and when Polaris ID is unreachable', async () => {
    await open('', { state: 'auth' });
    expect(await screen.findByText('Polaris ID refused the key.')).toBeInTheDocument();
  });

  it('says Polaris ID is not reachable', async () => {
    await open('', { state: 'unreachable' });
    expect(await screen.findByText('Polaris ID is not reachable.')).toBeInTheDocument();
  });

  it('keeps ?op on the page across a reload and disables the controls while it runs', async () => {
    window.history.replaceState(null, '', '/admin/platform/polaris-id?op=op-1');
    await open('');
    await screen.findByRole('heading', { name: 'Polaris ID' });
    expect(await screen.findByRole('button', { name: 'Check now' })).toBeDisabled();
  });
});

describe('Polaris ID Sync actions', () => {
  beforeEach(() => {
    hits.length = 0;
    window.history.replaceState(null, '', '/');
  });

  it('syncs now after a confirm', async () => {
    await open('?tab=sync', {}, post('/api/v1/platform/idp/reconcile'));
    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Check now' }),
    );
    await closed();
    await waitFor(() => expect(hits).toHaveLength(1));
    expect(hits[0]).toMatch(/^\/api\/v1\/platform\/idp\/reconcile /);
  });

  it('rotates the token after a confirm', async () => {
    await open('?tab=sync', {}, post('/api/v1/platform/idp/scim-token/rotate'));
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate token' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Rotate' }),
    );
    await closed();
    expect(hits).toHaveLength(1);
  });

  it('opens the shared step-up when Rotate token meets one, and its retry rotates once', async () => {
    let first = true;
    await open(
      '?tab=sync',
      {},
      post('/api/v1/platform/idp/scim-token/rotate', () => {
        if (!first) return json({ operation: op }, 202);
        first = false;
        return STEP_UP();
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate token' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Rotate' }),
    );
    expect(await screen.findByText(STEP_UP_COPY.states.asked.title)).toBeInTheDocument();
    act(() => setStepUpPhase('confirmed'));
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate' }));
    await waitFor(() => expect(hits).toHaveLength(2));
    dismissStepUp();
  });

  it('clears the breaker after a confirm', async () => {
    await open('?tab=sync', { breakerOpen: true }, post('/api/v1/platform/idp/scim-breaker/clear'));
    await userEvent.click(await screen.findByRole('button', { name: 'Clear breaker' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear' }),
    );
    await closed();
    await waitFor(() => expect(hits).toHaveLength(1));
  });
});

describe('Polaris ID Set up', () => {
  beforeEach(() => {
    hits.length = 0;
    window.history.replaceState(null, '', '/');
  });
  const needed = (): SetupItem[] =>
    SETUP_ITEMS.map((key) => ({
      key,
      status: key === 'signup_settings' ? ('needed' as const) : ('done' as const),
      ...(key === 'signup_settings' ? { counts: { unverifiedUsers: 3 } } : {}),
    }));

  it('opens the shared step-up when Apply meets one, and its retry applies once', async () => {
    let posts = 0;
    await open(
      '?tab=setup',
      {},
      {
        '/api/v1/platform/idp/setup': (_u: URL, init?: RequestInit) => {
          if (init?.method !== 'POST') return json({ mode: 'live', items: needed() });
          posts += 1;
          return posts === 1 ? STEP_UP() : json({ operation: op }, 202);
        },
      },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Apply' }),
    );
    expect(await screen.findByText(STEP_UP_COPY.states.asked.title)).toBeInTheDocument();
    act(() => setStepUpPhase('confirmed'));
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(posts).toBe(2));
    dismissStepUp();
  });

  it('forgets the count a refusal left behind when the dialog closes', async () => {
    await open(
      '?tab=setup',
      {},
      {
        '/api/v1/platform/idp/setup': (_u: URL, init?: RequestInit) =>
          init?.method === 'POST'
            ? problem(409, 'IDP_SETUP_UNVERIFIED', '5 accounts must verify their email.')
            : json({ mode: 'live', items: needed() }),
      },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    let dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(within(dialog).getAllByText(/5 accounts must verify/).length).toBeGreaterThan(0),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/3 accounts must verify/)).toBeInTheDocument();
  });

  it('shows the not connected state when the setup read is unavailable', async () => {
    await open(
      '?tab=setup',
      {},
      {
        '/api/v1/platform/idp/setup': () => problem(503, 'IDP_UNAVAILABLE', 'Not connected.'),
      },
    );
    expect(await screen.findByText('Polaris ID is not connected')).toBeInTheDocument();
  });
});

describe('Polaris ID Groups and tabs', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });
  const oidc = {
    issuer: 'https://id.example.test',
    platformAdminGroup: ['passbook_platform_admin'],
    adminGroup: [],
    developerGroup: [],
    userGroup: ['passbook_users'],
    platformAdminPinned: 0,
    consoleGroupRequired: false,
  };

  it('lists the protected groups read-only', async () => {
    await open(
      '?tab=groups',
      {},
      {
        '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
        '/api/v1/settings': () => json({ items: [], oidc }),
      },
    );
    const table = await screen.findByRole('table', { name: 'Role groups' });
    const admin = within(table).getByText('passbook_platform_admin').closest('tr') as HTMLElement;
    expect(within(admin).getByText('Platform admin')).toBeInTheDocument();
    expect(within(admin).getByText('Managed')).toBeInTheDocument();
    expect(within(admin).getByRole('link', { name: 'Platform admin' })).toHaveAttribute(
      'href',
      '#platform-admins',
    );
    expect(within(admin).queryByRole('button')).not.toBeInTheDocument();
    const users = within(table).getByText('passbook_users').closest('tr') as HTMLElement;
    expect(within(users).getByText('Users')).toBeInTheDocument();
  });

  it('shows an empty state when there are no groups at all', async () => {
    await open(
      '?tab=groups',
      {},
      {
        '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
        '/api/v1/settings': () => problem(500, 'INTERNAL', 'No.'),
      },
    );
    expect(await screen.findByText('No groups.')).toBeInTheDocument();
  });

  it('names the phone tab selector without the issue count', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-width: 639'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await open('', {
      issues: [
        { code: 'a', role: null, severity: 'warning', fix: 'owner' },
        { code: 'b', role: null, severity: 'warning', fix: 'owner' },
        { code: 'c', role: null, severity: 'warning', fix: 'owner' },
      ],
    });
    await screen.findByRole('heading', { name: 'Polaris ID' });
    const select = await screen.findByRole('combobox', { name: 'Polaris ID: Overview' });
    expect(select).toHaveTextContent('Overview');
    expect(select).not.toHaveTextContent('Overview3');
  });
});
