import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, renderApp } from '../../lib/test-utils.tsx';
import { CONNECTOR, connection, connectionDetail, ORG } from '../passes/test-fixtures.ts';

const leave = vi.hoisted(() => vi.fn());
vi.mock('./oauth-leave.ts', () => ({ leaveFor: leave }));

const membership = membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug });
const method = (init?: RequestInit) => (init?.method ?? 'GET').toUpperCase();

const MOCK = {
  ...CONNECTOR,
  type: 'oauth-mock',
  displayName: 'Mock vendor',
  description: 'Records from a vendor you sign in to.',
  capabilities: {
    ...CONNECTOR.capabilities,
    webhook: false,
    auth: 'oauth2',
    read: { list: true, fetch: false, delta: false, import: false, upload: false },
  },
  configSchema: { type: 'object', properties: {} },
  secretSchema: null,
};

function handlers(posts: { path: string; body?: unknown }[], connected = false, secret?: string) {
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/connectors': () => json({ items: [MOCK], nextCursor: null }),
    '/api/v1/connectors/oauth-mock': () => json(MOCK),
    '/api/v1/templates': () => json({ items: [], nextCursor: null }),
    '/api/v1/connections': (_u: URL, init?: RequestInit) => {
      if (method(init) !== 'POST') return json({ items: [], nextCursor: null });
      posts.push({ path: 'create', body: JSON.parse(String(init?.body)) });
      return json(
        { ...connection({ id: 'c9', connectorType: 'oauth-mock' }), webhookSecret: secret },
        201,
      );
    },
    '/api/v1/connections/c9': () =>
      json(connectionDetail({ id: 'c9', connectorType: 'oauth-mock', hasCredential: connected })),
    '/api/v1/connections/c9/oauth/start': (_u: URL, init?: RequestInit) => {
      posts.push({ path: 'start', body: init?.body });
      return json({ url: 'https://vendor.example/authorize?state=abc' });
    },
  };
}

beforeEach(() => leave.mockReset());

describe('oauth connection', () => {
  it('creates the connection, then sends the person to the vendor to sign in', async () => {
    const user = userEvent.setup();
    const posts: { path: string; body?: unknown }[] = [];
    await renderApp('/admin/connections/new', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(posts),
    });
    await user.click(await screen.findByRole('radio', { name: /Mock vendor/ }));
    const next = () =>
      user.click(
        screen.getByRole('button', { name: /^(Next|Create connection|Create without mappings)$/ }),
      );
    await next();
    expect(await screen.findByText('Sign in to Mock vendor next')).toBeVisible();
    await user.type(await screen.findByLabelText(/^Name/), 'Vendor orders');
    for (let i = 0; i < 5; i++) await next();
    expect(await screen.findByText('You sign in to Mock vendor next.')).toBeVisible();
    await next();
    expect(await screen.findByText('Waiting for Mock vendor')).toBeVisible();
    await waitFor(() =>
      expect(leave).toHaveBeenCalledWith('https://vendor.example/authorize?state=abc'),
    );
    expect(posts.map((p) => p.path)).toEqual(['create', 'start']);
    expect(posts[0]?.body).toMatchObject({ connectorType: 'oauth-mock', name: 'Vendor orders' });
  });

  it('with a webhook secret made, does not start sign-in and opens the connection to show it', async () => {
    const user = userEvent.setup();
    const posts: { path: string; body?: unknown }[] = [];
    await renderApp('/admin/connections/new', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers(posts, false, 'a'.repeat(64)),
    });
    await user.click(await screen.findByRole('radio', { name: /Mock vendor/ }));
    const next = () =>
      user.click(
        screen.getByRole('button', { name: /^(Next|Create connection|Create without mappings)$/ }),
      );
    await next();
    await user.type(await screen.findByLabelText(/^Name/), 'Vendor orders');
    for (let i = 0; i < 5; i++) await next();
    await next();
    expect(await screen.findByRole('button', { name: 'Open connection' })).toBeVisible();
    expect(screen.queryByText('Waiting for Mock vendor')).toBeNull();
    expect(posts.map((p) => p.path)).toEqual(['create']);
  });

  it('says when sign-in failed, from the callback redirect through the legacy route', async () => {
    const user = userEvent.setup();
    const posts: { path: string; body?: unknown }[] = [];
    await renderApp('/admin/connections/c9?oauth=failed', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: { ...handlers(posts), '/api/v1/connections/c9/health': () => json({}) },
    });
    expect(await screen.findByText('Mock vendor returned an error')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(leave).toHaveBeenCalled());
  });

  it('offers Connect while no token is held', async () => {
    await renderApp('/admin/connections/c9', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: { ...handlers([]), '/api/v1/connections/c9/health': () => json({}) },
    });
    expect(await screen.findByText('Not connected')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeVisible();
  });

  it('confirms a finished sign-in and ignores an unknown result', async () => {
    const opts = {
      session: 'admin' as const,
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: { ...handlers([], true), '/api/v1/connections/c9/health': () => json({}) },
    };
    const first = await renderApp('/admin/connections/c9?oauth=connected', opts);
    expect(await screen.findByText('Connected')).toBeVisible();
    first.unmount();
    await renderApp('/admin/connections/c9?oauth=bogus', opts);
    await screen.findByText(/Mock vendor|c9/);
    expect(screen.queryByText('Connected')).toBeNull();
  });
});
