import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

vi.mock('./oauth-leave.ts', () => ({ leaveFor: vi.fn() }));

const membership = membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug });
const method = (init?: RequestInit) => (init?.method ?? 'GET').toUpperCase();

const WRITER = {
  ...CONNECTOR,
  type: 'json-feed',
  displayName: 'Square',
  capabilities: { ...CONNECTOR.capabilities, write: { objects: { customers: ['update'] } } },
  configSchema: { type: 'object', properties: {} },
  secretSchema: null,
};
const READER = {
  ...WRITER,
  type: 'json-read',
  displayName: 'Feed',
  capabilities: CONNECTOR.capabilities,
};
const WEBHOOK = {
  ...CONNECTOR,
  type: 'webhook-push',
  displayName: 'Webhook push',
  capabilities: { poll: false, delta: false, webhook: true, import: false, snapshot: false },
  configSchema: { type: 'object', properties: {} },
  secretSchema: null,
};
const OAUTH = {
  ...WRITER,
  type: 'oauth-mock',
  displayName: 'Mock vendor',
  capabilities: { ...WRITER.capabilities, webhook: false, auth: 'oauth2' },
};
const ALL = [WRITER, READER, WEBHOOK, OAUTH];

function handlers(posts: Record<string, unknown>[]) {
  const detail = (type: string) => ALL.find((c) => c.type === type);
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/connectors': () => json({ items: ALL, nextCursor: null }),
    ...Object.fromEntries(
      ALL.map((c) => [`/api/v1/connectors/${c.type}`, () => json(detail(c.type))]),
    ),
    '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
    '/api/v1/templates/tpl1': () => json(templateDetail()),
    '/api/v1/connections': (_u: URL, init?: RequestInit) => {
      if (method(init) !== 'POST') return json({ items: [], nextCursor: null });
      const body = JSON.parse(String(init?.body)) as { connectorType: string };
      posts.push(body);
      return json(connection({ id: 'c9', connectorType: body.connectorType }), 201);
    },
    '/api/v1/connections/c9': () => json(connectionDetail({ id: 'c9' })),
    '/api/v1/connections/c9/oauth/start': () => json({ url: 'https://vendor.example/a' }),
    '/api/v1/connectors/webhook-push/recipes/custom/setup': () => json(GUIDES.custom),
    '/api/v1/connections/c9/setup': () => json(setupOf('custom')),
    '/api/v1/connections/c9/webhook-arrivals': () => json({ items: [], nextCursor: null }),
  };
}

type User = ReturnType<typeof userEvent.setup>;
const next = (user: User) =>
  user.click(
    screen.getByRole('button', { name: /^(Next|Create connection|Create without mappings)$/ }),
  );

async function open(user: User, name: RegExp, posts: Record<string, unknown>[]) {
  await renderApp('/admin/connections/new', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: ORG.id,
    handlers: handlers(posts),
  });
  await user.click(await screen.findByRole('radio', { name }));
  await next(user);
  await user.type(await screen.findByLabelText(/^Name/), 'Flow');
}

async function mapName(user: User) {
  await user.click(screen.getByRole('combobox', { name: 'Template' }));
  await user.click(await screen.findByRole('option', { name: 'Copper card' }));
  await user.click(screen.getByRole('button', { name: 'Add mapping' }));
}

describe('wizard Objects and mapping steps', () => {
  it('walks a connector that writes: Objects, then per-field direction and master', async () => {
    const user = userEvent.setup();
    const posts: Record<string, unknown>[] = [];
    await open(user, /Square/, posts);
    await next(user);
    expect(await screen.findByRole('radio', { name: /Square/ })).toBeChecked();
    await next(user);
    await mapName(user);
    await user.click(await screen.findByRole('button', { name: 'Auto-map by name' }));
    const group = await screen.findByRole('radiogroup', { name: 'Direction' });
    await user.click(within(group).getByRole('radio', { name: 'Both' }));
    await next(user);
    await next(user);
    expect(await screen.findByText('Choose a master.')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: /Master/ }));
    await user.click(await screen.findByRole('option', { name: 'Square' }));
    for (let i = 0; i < 4; i++) await next(user);
    await waitFor(() => expect(posts).toHaveLength(1));
    const mapping = posts[0]?.mapping as Record<string, unknown>;
    expect(Object.values(mapping)).toContainEqual(
      expect.objectContaining({ direction: 'both', master: 'external' }),
    );
  });

  it('keeps Out and Both off for a read-only connector', async () => {
    const user = userEvent.setup();
    const posts: Record<string, unknown>[] = [];
    await open(user, /Feed/, posts);
    await next(user);
    await next(user);
    await mapName(user);
    const group = await screen.findByRole('radiogroup', { name: 'Direction' });
    expect(within(group).getByRole('radio', { name: 'Out' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(group).getByRole('radio', { name: 'Both' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('walks a webhook sender through Objects to the mapping', async () => {
    const user = userEvent.setup();
    const posts: Record<string, unknown>[] = [];
    await open(user, /Webhook push/, posts);
    await next(user);
    expect(await screen.findByText('One object per connection')).toBeInTheDocument();
    await next(user);
    expect(await screen.findByRole('combobox', { name: 'Template' })).toBeInTheDocument();
  });

  it('walks an OAuth connector through Objects before Create', async () => {
    const user = userEvent.setup();
    const posts: Record<string, unknown>[] = [];
    await open(user, /Mock vendor/, posts);
    await next(user);
    expect(await screen.findByRole('radio', { name: /Mock vendor/ })).toBeChecked();
    await next(user);
    await mapName(user);
    for (let i = 0; i < 4; i++) await next(user);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ connectorType: 'oauth-mock' });
  });
});
