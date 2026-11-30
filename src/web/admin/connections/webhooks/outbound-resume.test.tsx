import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '../../../lib/test-utils.tsx';
import { hooks, manager } from './test-fixtures.ts';

const open = (handlers: ReturnType<typeof hooks>) =>
  renderApp('/admin/connections/webhooks/we1/setup', {
    session: 'admin',
    memberships: [manager],
    selectedOrg: 'org1',
    handlers,
  });

describe('resuming an endpoint that fails to load', () => {
  it('names the webhook on a 404', async () => {
    await open(
      hooks([], undefined, {
        '/api/v1/webhook-endpoints/we1': () => json({ code: 'not_found' }, 404),
      }),
    );
    expect(await screen.findByText('Webhook not found')).toBeVisible();
  });

  it('names the webhook on a server error', async () => {
    await open(
      hooks([], undefined, {
        '/api/v1/webhook-endpoints/we1': () => json({ code: 'internal' }, 500),
      }),
    );
    expect(await screen.findByText('Webhook did not load.')).toBeVisible();
  });
});
