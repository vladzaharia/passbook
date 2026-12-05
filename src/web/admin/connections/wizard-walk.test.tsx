import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, renderApp } from '../../lib/test-utils.tsx';
import {
  CONNECTOR,
  connection,
  connectionDetail,
  ORG,
  templateDetail,
  templateSummary,
} from '../passes/test-fixtures.ts';
import { GUIDES, setupOf } from './setup-fixtures.ts';

const leave = vi.hoisted(() => vi.fn());
vi.mock('./oauth-leave.ts', () => ({ leaveFor: leave }));

const membership = membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug });
const method = (init?: RequestInit) => (init?.method ?? 'GET').toUpperCase();
const WRITE = { write: { objects: { customers: ['update'] } } };
const base = { configSchema: { type: 'object', properties: {} }, secretSchema: null };

const HTTP = {
  ...CONNECTOR,
  ...base,
  type: 'http-json',
  displayName: 'Feed',
  capabilities: { ...CONNECTOR.capabilities, ...WRITE },
};
const WEBHOOK = {
  ...CONNECTOR,
  ...base,
  type: 'webhook-push',
  displayName: 'Webhook push',
  capabilities: { poll: false, delta: false, webhook: true, import: false, snapshot: false },
};
const OAUTH = {
  ...HTTP,
  type: 'oauth-mock',
  displayName: 'Mock vendor',
  oauthScopes: ['read:customers', 'write:customers'],
  capabilities: { ...HTTP.capabilities, webhook: false, auth: 'oauth2' },
};
const ALL = [HTTP, WEBHOOK, OAUTH];

type Call = { method: string; path: string; body?: Record<string, unknown> };

function handlers(calls: Call[], startFails = false) {
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/connectors': () => json({ items: ALL, nextCursor: null }),
    ...Object.fromEntries(ALL.map((c) => [`/api/v1/connectors/${c.type}`, () => json(c)])),
    '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
    '/api/v1/templates/tpl1': () => json(templateDetail()),
    '/api/v1/connectors/http-json/objects': () =>
      json({
        items: [
          { key: 'customers', label: 'Customers', required: true, scope: null },
          { key: 'orders', label: 'Orders', required: false, scope: 'Read orders' },
        ],
      }),
    '/api/v1/connections': (_u: URL, init?: RequestInit) => {
      if (method(init) !== 'POST') return json({ items: [], nextCursor: null });
      const body = JSON.parse(String(init?.body)) as Call['body'];
      calls.push({ method: 'POST', path: 'create', ...(body ? { body } : {}) });
      return json(connection({ id: 'c9', connectorType: String(body?.connectorType) }), 201);
    },
    '/api/v1/connections/c9': () => json(connectionDetail({ id: 'c9' })),
    '/api/v1/connections/c9/outbound': (_u: URL, init?: RequestInit) => {
      calls.push({ method: 'PUT', path: 'outbound', body: JSON.parse(String(init?.body)) });
      return json({ enabled: true, pending: 0, dead: 0 });
    },
    '/api/v1/connections/c9/health': () => json({}),
    '/api/v1/connections/c9/oauth/start': () => {
      calls.push({ method: 'POST', path: 'start' });
      return startFails
        ? json({ title: 'invalid_scope', status: 400 }, 400)
        : json({ url: 'https://vendor.example/a' });
    },
    '/api/v1/connectors/webhook-push/recipes/custom/setup': () => json(GUIDES.custom),
    '/api/v1/connections/c9/setup': () => json(setupOf('custom')),
    '/api/v1/connections/c9/webhook-arrivals': () => json({ items: [], nextCursor: null }),
  };
}

type User = ReturnType<typeof userEvent.setup>;
const next = (user: User) =>
  user.click(
    screen.getByRole('button', {
      name: /^(Next|Create connection|Create without mappings|Try again)$/,
    }),
  );

async function toMapping(
  user: User,
  name: RegExp,
  calls: Call[],
  startFails = false,
  onObjects?: () => Promise<void>,
) {
  await renderApp('/admin/connections/new', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: ORG.id,
    handlers: handlers(calls, startFails),
  });
  await user.click(await screen.findByRole('radio', { name }));
  await next(user);
  await user.type(await screen.findByLabelText(/^Name/), 'Flow');
  await next(user);
  if (name.test('Feed'))
    expect(await screen.findByRole('checkbox', { name: 'Customers' })).toBeChecked();
  else expect(await screen.findByRole('radio', { name })).toBeChecked();
  await onObjects?.();
  await next(user);
  await user.click(await screen.findByRole('combobox', { name: 'Template' }));
  await user.click(await screen.findByRole('option', { name: 'Copper card' }));
  await user.click(screen.getByRole('button', { name: 'Add mapping' }));
  await user.click(await screen.findByRole('button', { name: 'Auto-map by name' }));
}

beforeEach(() => leave.mockReset());

describe('wizard walk, all seven steps', () => {
  it('http-json: mapping, outbound and the done view reach the API', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Feed/, calls);
    const group = await screen.findByRole('radiogroup', { name: 'Direction' });
    await user.click(within(group).getByRole('radio', { name: 'Both' }));
    await user.click(screen.getByRole('combobox', { name: /Master/ }));
    await user.click(await screen.findByRole('option', { name: 'Feed' }));
    await next(user);
    expect(await screen.findByText(/The master wins each two-way field/)).toBeVisible();
    await user.click(screen.getByRole('switch', { name: 'Send changes to Feed' }));
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(screen.getByRole('switch', { name: 'Send changes to Feed' })).toBeChecked();
    await next(user);
    await next(user);
    expect(await screen.findByText('Master per field wins')).toBeVisible();
    expect(screen.getByText('On')).toBeVisible();
    await next(user);
    expect(await screen.findByRole('button', { name: 'Open connection' })).toBeVisible();
    const create = calls.find((c) => c.path === 'create');
    expect(create?.body).toMatchObject({ connectorType: 'http-json', name: 'Flow' });
    expect(Object.values(create?.body?.mapping as object)).toContainEqual(
      expect.objectContaining({ direction: 'both', master: 'external' }),
    );
    expect(create?.body).toMatchObject({ outbound: true, deleteOnVoid: false });
    expect(calls.some((c) => c.path === 'outbound')).toBe(false);
  });

  it('http-json: delete on void is sent with outbound, in one create', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Feed/, calls);
    await next(user);
    await user.click(screen.getByRole('switch', { name: 'Send changes to Feed' }));
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(screen.getByText('Auth failures hold the queue')).toBeVisible();
    await user.click(screen.getByRole('switch', { name: /delete the Feed record/ }));
    await next(user);
    await next(user);
    await next(user);
    await screen.findByRole('button', { name: 'Open connection' });
    expect(calls.map((c) => c.path)).toEqual(['create']);
    expect(calls[0]?.body).toMatchObject({ outbound: true, deleteOnVoid: true });
  });

  it('http-json: objects come from the endpoint and are sent on create', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Feed/, calls, false, async () => {
      expect(await screen.findByText('Needs Read orders')).toBeVisible();
      expect(screen.getByRole('checkbox', { name: 'Customers' })).toBeDisabled();
      await user.click(screen.getByRole('checkbox', { name: 'Orders' }));
    });
    for (let i = 0; i < 4; i++) await next(user);
    await screen.findByRole('button', { name: 'Open connection' });
    expect(calls.find((c) => c.path === 'create')?.body?.objects).toEqual(['customers', 'orders']);
  });

  it('keeps outbound off by default and sends no outbound call', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Feed/, calls);
    for (let i = 0; i < 4; i++) await next(user);
    await screen.findByRole('button', { name: 'Open connection' });
    expect(calls.map((c) => c.path)).toEqual(['create']);
    expect(calls[0]?.body).not.toHaveProperty('outbound');
  });

  it('webhook: reads only, no outbound control, then creates', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await renderApp('/admin/connections/new', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(calls),
    });
    await user.click(await screen.findByRole('radio', { name: /Webhook push/ }));
    await next(user);
    await user.type(await screen.findByLabelText(/^Name/), 'Flow');
    let rules = false;
    for (let i = 0; i < 9 && !calls.some((c) => c.path === 'create'); i++) {
      rules ||= screen.queryByText('Not used. Every field is In.') !== null;
      expect(screen.queryByRole('switch')).toBeNull();
      await next(user);
      await screen.findByText(/Step \d of \d|Creating|connected/).catch(() => undefined);
    }
    await waitFor(() => expect(calls.some((c) => c.path === 'create')).toBe(true));
    expect(rules).toBe(true);
    expect(calls.some((c) => c.path === 'outbound')).toBe(false);
  });

  it('oauth: waits for the vendor, then leaves for it', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Mock vendor/, calls);
    for (let i = 0; i < 4; i++) await next(user);
    await waitFor(() => expect(leave).toHaveBeenCalledWith('https://vendor.example/a'));
    expect(calls.map((c) => c.path)).toEqual(['create', 'start']);
  });

  it('oauth: shows the vendor error and offers Try again', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await toMapping(user, /Mock vendor/, calls, true);
    for (let i = 0; i < 4; i++) await next(user);
    expect(await screen.findByText('Mock vendor returned an error')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open connection' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(calls.filter((c) => c.path === 'start')).toHaveLength(2));
  });

  it.each([
    ['refused', 'Mock vendor access refused', 'Try again'],
    ['expired', 'The approval link expired', 'Start again'],
  ])('oauth: %s on return offers a fresh sign-in', async (result, title, action) => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await renderApp(`/admin/connections/c9?oauth=${result}`, {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: {
        ...handlers(calls),
        '/api/v1/connections/c9': () =>
          json(connectionDetail({ id: 'c9', connectorType: 'oauth-mock' })),
      },
    });
    expect(await screen.findByText(title)).toBeVisible();
    await user.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('https://vendor.example/a'));
    expect(calls.map((c) => c.path)).toEqual(['start']);
  });

  it('oauth: the Connect step lists the scopes', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    await renderApp('/admin/connections/new', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(calls),
    });
    await user.click(await screen.findByRole('radio', { name: /Mock vendor/ }));
    await next(user);
    expect(await screen.findByText('read:customers')).toBeVisible();
    expect(screen.getByText('write:customers')).toBeVisible();
  });
});
