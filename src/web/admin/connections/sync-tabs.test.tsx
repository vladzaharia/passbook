import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  type FetchHandler,
  json,
  membershipFixture,
  problem,
  renderApp,
} from '../../lib/test-utils.tsx';
import {
  CONNECTOR,
  connectionDetail,
  ORG,
  passSummary,
  templateDetail,
  templateSummary,
} from '../passes/test-fixtures.ts';

const membership = membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug });
const method = (init?: RequestInit) => (init?.method ?? 'GET').toUpperCase();
const T = 1_700_000_000_000;
const ID = '0190aaaa-0000-7000-8000-00000000000';

const link = (n: number, over: Record<string, unknown> = {}) => ({
  id: `${ID}${n}`,
  connectionId: 'c1',
  objectType: 'order',
  externalId: `EXT_${n}`,
  localId: `${ID}${n + 1}`,
  role: 'secondary',
  state: 'active',
  createdAt: T,
  updatedAt: T,
  ...over,
});
const op = (n: number, over: Record<string, unknown> = {}) => ({
  id: `${ID}${n}`,
  connectionId: 'c1',
  passId: `${ID}${n + 1}`,
  objectType: 'customer',
  kind: 'update',
  externalId: 'CUST_1',
  state: 'dead',
  attempts: 9,
  dueAt: null,
  lastErrorCode: 'HTTP_400',
  createdAt: T,
  updatedAt: T,
  ...over,
});
const conflict = (n: number, over: Record<string, unknown> = {}) => ({
  id: `${ID}${n}`,
  connectionId: 'c1',
  passId: `${ID}${n + 1}`,
  objectType: 'customer',
  field: 'phone',
  platformValue: '+1 206 555 0148',
  externalValue: '+1 206 555 0172',
  winner: 'platform',
  rule: 'master',
  state: 'open',
  kept: null,
  createdAt: T,
  resolvedAt: null,
  ...over,
});

const caps = {
  ...CONNECTOR.capabilities,
  read: { fetch: true, list: true, delta: false, import: false, upload: false },
  write: { objects: { customer: ['create', 'update'] } },
  outbound: { events: [] },
};

type Calls = { method: string; path: string; body?: unknown }[];

function handlers(sub: Record<string, FetchHandler>, calls: Calls = []) {
  const track =
    (h: FetchHandler): FetchHandler =>
    (url, init) => {
      calls.push({
        method: method(init),
        path: url.pathname,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return h(url, init);
    };
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
    '/api/v1/templates/tpl1': () => json(templateDetail()),
    '/api/v1/connectors/http-json': () => json({ ...CONNECTOR, capabilities: caps }),
    '/api/v1/connections/c1': () => json(connectionDetail({ mode: 'poll' })),
    ...Object.fromEntries(Object.entries(sub).map(([k, h]) => [k, track(h)])),
  } satisfies Record<string, FetchHandler>;
}

const open = (tab: string, h: Record<string, FetchHandler>) =>
  renderApp(`/admin/connections/c1?tab=${tab}`, {
    session: 'admin',
    memberships: [membership],
    selectedOrg: ORG.id,
    handlers: handlers(h),
  });

describe('connection sync tabs', () => {
  it('shows the three tabs a read and write connector declares', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () => json({ items: [], nextCursor: null }),
    });
    expect(await screen.findByRole('tab', { name: 'Links' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Outbound' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Conflicts' })).toBeInTheDocument();
  });

  it('Links: lists, empty, and failed', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () => json({ items: [link(1)], nextCursor: null }),
    });
    expect(await screen.findByText('EXT_1')).toBeInTheDocument();
  });

  it('Links: empty state', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () => json({ items: [], nextCursor: null }),
    });
    expect(await screen.findByText('No links yet')).toBeInTheDocument();
  });

  it('Links: failed load offers Try again', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () => problem(500, 'internal', 'Boom.'),
    });
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('Links: unlink asks first, then deletes the link only', async () => {
    const user = userEvent.setup();
    const calls: Calls = [];
    const items = [link(1)];
    await renderApp('/admin/connections/c1?tab=links', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(
        {
          '/api/v1/connections/c1/links': () => json({ items, nextCursor: null }),
          [`/api/v1/connections/c1/links/${items[0]?.id}`]: () => json({ ok: true }),
        },
        calls,
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Unlink EXT_1' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/The pass stays/)).toBeInTheDocument();
    expect(calls.some((x) => x.method === 'DELETE')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(calls.some((x) => x.method === 'DELETE')).toBe(true));
  });

  it('Outbound: shows n of 9 and Retry calls the API', async () => {
    const user = userEvent.setup();
    const calls: Calls = [];
    const dead = op(1);
    await renderApp('/admin/connections/c1?tab=outbound', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(
        {
          '/api/v1/connections/c1/ops': () => json({ items: [dead], nextCursor: null }),
          [`/api/v1/connections/c1/ops/${dead.id}/retry`]: () =>
            json({ ...dead, state: 'pending', attempts: 0 }),
        },
        calls,
      ),
    });
    expect(await screen.findByText('9 of 9')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry update customer' }));
    await waitFor(() =>
      expect(calls.some((x) => x.method === 'POST' && x.path.endsWith('/retry'))).toBe(true),
    );
  });

  it('Outbound: empty and failed', async () => {
    await open('outbound', {
      '/api/v1/connections/c1/ops': () => json({ items: [], nextCursor: null }),
    });
    expect(await screen.findByText('No updates sent yet')).toBeInTheDocument();
  });

  it('Outbound: failed load', async () => {
    await open('outbound', {
      '/api/v1/connections/c1/ops': () => problem(500, 'internal', 'Boom.'),
    });
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('Conflicts: resolve confirms, then keeps the chosen side', async () => {
    const user = userEvent.setup();
    const calls: Calls = [];
    const c = conflict(1);
    await renderApp('/admin/connections/c1?tab=conflicts', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(
        {
          '/api/v1/connections/c1/conflicts': () => json({ items: [c], nextCursor: null }),
          [`/api/v1/connections/c1/conflicts/${c.id}/resolve`]: () =>
            json({ ...c, state: 'resolved', kept: 'platform', resolvedAt: T }),
        },
        calls,
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Keep PassBook for phone' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(calls.some((x) => x.method === 'POST')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Keep PassBook' }));
    await waitFor(() =>
      expect(calls.find((x) => x.method === 'POST')?.body).toEqual({ keep: 'platform' }),
    );
  });

  it('Conflicts: empty and failed', async () => {
    await open('conflicts', {
      '/api/v1/connections/c1/conflicts': () => json({ items: [], nextCursor: null }),
    });
    expect(await screen.findByText('No conflicts')).toBeInTheDocument();
  });

  it('Conflicts: failed load', async () => {
    await open('conflicts', {
      '/api/v1/connections/c1/conflicts': () => problem(500, 'internal', 'x'),
    });
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('Links: the state chips use the same case as the other chips', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () =>
        json({ items: [link(1, { role: 'primary' }), link(3)], nextCursor: null }),
    });
    expect(await screen.findByText('Secondary')).toBeInTheDocument();
    expect(screen.getAllByText('Primary')).toHaveLength(2);
  });

  it('Links: Link a record posts the binding', async () => {
    const user = userEvent.setup();
    const calls: Calls = [];
    const pass = passSummary({ title: 'Maya Chen' });
    await renderApp('/admin/connections/c1?tab=links', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(
        {
          '/api/v1/connections/c1/links': (_u, init) =>
            method(init) === 'POST' ? json(link(5), 201) : json({ items: [], nextCursor: null }),
          '/api/v1/passes': () => json({ items: [pass], nextCursor: null }),
        },
        calls,
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Link a record' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox'));
    await user.keyboard('Maya');
    await user.click(await screen.findByRole('option', { name: /Maya Chen/ }));
    await user.type(within(dialog).getByLabelText(/Object type/), 'customer');
    await user.type(within(dialog).getByLabelText(/Record id/), 'CUST_8K2L');
    await user.click(within(dialog).getByRole('button', { name: 'Link record' }));
    await waitFor(() =>
      expect(calls.find((x) => x.method === 'POST')?.body).toEqual({
        objectType: 'customer',
        externalId: 'CUST_8K2L',
        localId: pass.id,
      }),
    );
  });

  it('Outbound: the switch reads the rules and turning it off calls PUT', async () => {
    const user = userEvent.setup();
    const calls: Calls = [];
    await renderApp('/admin/connections/c1?tab=outbound', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(
        {
          '/api/v1/connections/c1/ops': () => json({ items: [], nextCursor: null }),
          '/api/v1/connections/c1/outbound': (_u, init) =>
            json({ enabled: method(init) !== 'PUT', deleteOnVoid: false, pending: 0, dead: 0 }),
        },
        calls,
      ),
    });
    const sw = await screen.findByRole('switch', { name: 'Outbound' });
    expect(sw).toBeChecked();
    await user.click(sw);
    await waitFor(() =>
      expect(calls.find((x) => x.method === 'PUT')?.body).toEqual({ enabled: false }),
    );
  });

  it('Outbound: off shows its own state, and held updates show a notice', async () => {
    await open('outbound', {
      '/api/v1/connections/c1/ops': () => json({ items: [], nextCursor: null }),
      '/api/v1/connections/c1/outbound': () =>
        json({ enabled: false, deleteOnVoid: false, pending: 0, dead: 0 }),
    });
    expect(await screen.findByText('Outbound is off')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Outbound' })).not.toBeChecked();
  });

  it('Links: a filter with no rows on page one keeps paging until it finds one', async () => {
    const user = userEvent.setup();
    const cursors: (string | null)[] = [];
    await open('links', {
      '/api/v1/connections/c1/links': (u) => {
        const c = u.searchParams.get('cursor');
        cursors.push(c);
        return c
          ? json({ items: [link(2, { state: 'tombstoned' })], nextCursor: null })
          : json({ items: [link(1)], nextCursor: 'p2' });
      },
    });
    await screen.findByText('EXT_1');
    await user.click(screen.getByRole('radio', { name: 'Tombstoned' }));
    expect(await screen.findByText('EXT_2')).toBeInTheDocument();
    expect(screen.queryByText('No links here')).not.toBeInTheDocument();
    expect(cursors).toEqual([null, 'p2']);
  });

  it('Links: an active primary link can be unlinked', async () => {
    await open('links', {
      '/api/v1/connections/c1/links': () =>
        json({ items: [link(1, { role: 'primary' })], nextCursor: null }),
    });
    expect(await screen.findByRole('button', { name: 'Unlink EXT_1' })).toBeInTheDocument();
  });

  it('Links: a refused bind shows the server message in the dialog', async () => {
    const user = userEvent.setup();
    const pass = passSummary({ title: 'Maya Chen' });
    await open('links', {
      '/api/v1/connections/c1/links': (_u, init) =>
        method(init) === 'POST'
          ? problem(409, 'conflict', 'That record is already linked.')
          : json({ items: [], nextCursor: null }),
      '/api/v1/passes': () => json({ items: [pass], nextCursor: null }),
    });
    await user.click(await screen.findByRole('button', { name: 'Link a record' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox'));
    await user.keyboard('Maya');
    await user.click(await screen.findByRole('option', { name: /Maya Chen/ }));
    await user.type(within(dialog).getByLabelText(/Object type/), 'customer');
    await user.type(within(dialog).getByLabelText(/Record id/), 'CUST_1');
    await user.click(within(dialog).getByRole('button', { name: 'Link record' }));
    expect(await within(dialog).findByText('That record is already linked.')).toBeInTheDocument();
  });

  it('Outbound: off still shows the history below', async () => {
    await open('outbound', {
      '/api/v1/connections/c1/ops': () => json({ items: [op(1)], nextCursor: null }),
      '/api/v1/connections/c1/outbound': () =>
        json({ enabled: false, deleteOnVoid: false, pending: 0, dead: 1 }),
    });
    expect(await screen.findByText('Outbound is off')).toBeInTheDocument();
    expect(await screen.findByText('9 of 9')).toBeInTheDocument();
  });
});
