import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { WebhookEndpointDto } from '@/shared/contracts/webhooks.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { zapierSetup } from '../../../worker/connectors/zapier/setup-guide.ts';
import { type FetchHandler, json, problem, renderApp } from '../../lib/test-utils.tsx';
import { EVENT_LABEL } from '../../ui/webhooks/labels.ts';
import { CONNECTOR, connectionDetail, ORG } from '../passes/test-fixtures.ts';
import {
  type Calls,
  endpoint,
  HOUR,
  hooks,
  manager,
  NOW,
  reader,
} from './webhooks/test-fixtures.ts';

const NAME = 'Northwind Climbing Zaps';
const ZAPIER = { ...CONNECTOR, type: 'zapier', displayName: 'Zapier' };
const key = (over: Record<string, unknown> = {}) => ({
  id: 'k1',
  orgId: ORG.id,
  name: `Zapier: ${NAME}`,
  prefix: 'abcd1234',
  secretPrefix: 'pb_live_demo01',
  scopes: ['zapier:hooks'],
  mode: 'live',
  createdBy: null,
  createdByName: null,
  createdAt: NOW - 24 * HOUR,
  lastUsedAt: NOW - HOUR,
  expiresAt: null,
  revokedAt: null,
  kind: 'service',
  roles: [],
  retireAt: null,
  ipAllow: [],
  ...over,
});

function setup(
  calls: Calls[],
  endpoints = [endpoint({ ownerConnectionId: 'c1' })],
  keys = [key()],
) {
  const log = (url: URL, init?: RequestInit) =>
    calls.push({
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      search: url.search,
      body: undefined,
    });
  return {
    ...hooks(calls, { endpoints }),
    '/api/v1/connectors/zapier': () => json(ZAPIER),
    '/api/v1/connections/c1': () =>
      json(connectionDetail({ connectorType: 'zapier', name: NAME, mode: 'manual' })),
    '/api/v1/api-keys': (url: URL, init?: RequestInit) => {
      log(url, init);
      return json({ items: keys, nextCursor: null });
    },
    '/api/v1/api-keys/k1': (url: URL, init?: RequestInit) => {
      log(url, init);
      return json({ ok: true });
    },
    '/api/v1/connections/c1/zapier-key': (url: URL, init?: RequestInit) => {
      log(url, init);
      if (!init?.method || init.method === 'GET')
        return keys[0]
          ? json(keys[0])
          : problem(404, 'CONNECTION_KEY_NOT_FOUND', 'This connection has no key.');
      return json({ ...key({ id: 'k2' }), secret: 'pb_live_shown_once' }, 201);
    },
    '/api/v1/connections/c1/zapier-hooks/we1': (url: URL, init?: RequestInit) => {
      log(url, init);
      return json({ ok: true });
    },
  };
}

const GUIDE = {
  ...zapierSetup,
  values: { endpointUrl: null, signatureHeader: null, timestampHeader: null, hasSecret: false },
};

const open = (
  calls: Calls[],
  as = manager,
  endpoints?: WebhookEndpointDto[],
  extra: Record<string, FetchHandler> = {},
  path = '/admin/connections/c1?tab=zaps',
) =>
  renderApp(path, {
    session: 'admin',
    memberships: [as],
    selectedOrg: ORG.id,
    handlers: {
      '/api/v1/connections/c1/setup': () => json(GUIDE),
      ...setup(calls, endpoints),
      ...extra,
    },
  });

describe('Zaps tab', () => {
  it('lists the hooks with status and the reason a disabled one stopped', async () => {
    const calls: Calls[] = [];
    await open(calls, manager, [
      endpoint({ id: 'we1', ownerConnectionId: 'c1', eventTypes: ['pass.issued'] }),
      endpoint({
        id: 'we2',
        ownerConnectionId: 'c1',
        eventTypes: ['pass.scanned'],
        status: 'disabled',
        disabledReason: 'revoked',
      }),
    ]);
    const table = await screen.findByRole('table', { name: 'Zaps' });
    expect(within(table).getByRole('button', { name: EVENT_LABEL['pass.issued'] })).toBeVisible();
    expect(within(table).getByText('Active')).toBeVisible();
    expect(within(table).getByText('Disabled: Key revoked')).toBeVisible();
    expect(calls.some((c) => c.search.includes('owner=c1'))).toBe(true);
  });

  it('deletes one hook after a confirm that says the Zap stops getting events', async () => {
    const calls: Calls[] = [];
    const user = userEvent.setup();
    await open(calls);
    await user.click(await screen.findByRole('button', { name: /^Delete hook for / }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/The Zap stops getting events/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'DELETE',
          path: '/api/v1/connections/c1/zapier-hooks/we1',
        }),
      ),
    );
  });

  it('shows the key prefix and mode, and hides actions from a reader', async () => {
    await open([], reader);
    expect(await screen.findByText('pb_live_demo01…')).toBeVisible();
    expect(screen.getAllByText('Live').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete hook for / })).toBeNull();
  });

  it('reconnects: confirm, new key shown once, turn Zaps off and on', async () => {
    const calls: Calls[] = [];
    const user = userEvent.setup();
    await open(calls);
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Turn each Zap off and on/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Make key' }));
    expect(await screen.findByRole('button', { name: 'Copy API key' })).toBeVisible();
    expect(calls).toContainEqual(
      expect.objectContaining({ method: 'POST', path: '/api/v1/connections/c1/zapier-key' }),
    );
  });

  it('revokes the key after a confirm', async () => {
    const calls: Calls[] = [];
    const user = userEvent.setup();
    await open(calls);
    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({ method: 'DELETE', path: '/api/v1/api-keys/k1' }),
      ),
    );
  });

  it('shows the two-sided guide the API serves, in the Zaps tab', async () => {
    await open([], manager, [endpoint({ ownerConnectionId: 'c1', lastSuccessAt: null })]);
    expect(await screen.findByText('Copy the key')).toBeVisible();
    expect(screen.getByText('Add PassBook to a Zap')).toBeVisible();
    expect(screen.getByText('Pick a trigger')).toBeVisible();
    expect(screen.getByText('Test the zap')).toBeVisible();
    expect(screen.getByText('Waiting for the first Zap run')).toBeInTheDocument();
    expect(screen.getByText('Use the key above. Reconnect makes a new one.')).toBeInTheDocument();
  });

  it('ticks the last step once a Zap has delivered', async () => {
    await open([]);
    expect(await screen.findByText('Test the zap')).toBeVisible();
    expect(screen.getByText(/^Seen/)).toBeInTheDocument();
    expect(screen.queryByText('Waiting for the first Zap run')).toBeNull();
  });

  it('puts the new key in the guide while the key card shows it', async () => {
    const user = userEvent.setup();
    await open([]);
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Make key' }),
    );
    expect(await screen.findByRole('button', { name: 'Copy API key' })).toBeVisible();
    expect(screen.queryByText('Use the key above. Reconnect makes a new one.')).toBeNull();
  });

  it('opens on the Zaps tab when the URL names none', async () => {
    await open([], manager, undefined, {}, '/admin/connections/c1');
    expect(await screen.findByRole('table', { name: 'Zaps' })).toBeVisible();
  });

  it('shows a deleted connection as an error, not as "No key"', async () => {
    await open([], manager, undefined, {
      '/api/v1/connections/c1/zapier-key': () =>
        problem(404, 'CONNECTION_NOT_FOUND', 'Connection not found.'),
    });
    expect(await screen.findByText('The key not found')).toBeVisible();
    expect(screen.queryByText('No key')).toBeNull();
  });

  it('renders a refused key read as an error, not as "No key"', async () => {
    await open([], manager, undefined, {
      '/api/v1/connections/c1/zapier-key': () =>
        problem(403, 'FORBIDDEN', 'You cannot read this key.'),
    });
    expect(await screen.findByText(STATE_COPY.forbidden)).toBeVisible();
    expect(screen.queryByText('No key')).toBeNull();
    expect(screen.getByRole('button', { name: 'Make key' })).toBeDisabled();
  });

  it('clears the secret when the reveal closes', async () => {
    const user = userEvent.setup();
    await open([]);
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    await user.click(
      await within(await screen.findByRole('alertdialog')).findByRole('button', {
        name: 'Make key',
      }),
    );
    await screen.findByRole('button', { name: 'Copy API key' });
    await user.click(screen.getByRole('checkbox', { name: 'I saved the key' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Copy API key' })).toBeNull());
    expect(screen.queryByText('pb_live_shown_once')).toBeNull();
  });

  it('makes the first key without the resubscribe notice', async () => {
    const user = userEvent.setup();
    let made = false;
    await open([], manager, undefined, {
      '/api/v1/connections/c1/zapier-key': (_url: URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          made = true;
          return json({ ...key({ id: 'k2' }), secret: 'pb_live_shown_once' }, 201);
        }
        return made
          ? json(key({ id: 'k2' }))
          : problem(404, 'CONNECTION_KEY_NOT_FOUND', 'This connection has no key.');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Make key' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Make key' }),
    );
    await screen.findByRole('button', { name: 'Copy API key' });
    await user.click(screen.getByRole('checkbox', { name: 'I saved the key' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Copy API key' })).toBeNull());
    expect(screen.queryByText(/Turn each Zap off and on in Zapier/)).toBeNull();
  });

  it('says so when a replayed make returns no secret', async () => {
    const user = userEvent.setup();
    await open([], manager, undefined, {
      '/api/v1/connections/c1/zapier-key': (_url: URL, init?: RequestInit) =>
        !init?.method || init.method === 'GET' ? json(key()) : json(key({ id: 'k2' }), 201),
    });
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    await user.click(
      await within(await screen.findByRole('alertdialog')).findByRole('button', {
        name: 'Make key',
      }),
    );
    expect(await screen.findByText(/The key was already made/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Copy API key' })).toBeNull();
  });
});
