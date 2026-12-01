import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';

const org = {
  id: 'o1',
  slug: 'acme',
  name: 'Acme Gym',
  status: 'active',
  defaultIdentityId: null,
  branding: {},
  createdAt: 1,
  updatedAt: 1,
  counts: { passes: 0, templates: 0, connections: 0, apiKeys: 0 },
  countsCapped: false,
};

describe('org Pass assistant setting', () => {
  it('is on by default and saves assistant.enabled when switched off', async () => {
    let body: unknown;
    await renderApp('/admin/o/o1/settings', {
      session: 'admin',
      memberships: [membershipFixture('o1')],
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        '/api/v1/orgs/o1/workspace': () => json(org),
        '/api/v1/orgs/o1/plan': () => json({}),
        '/api/v1/wallet-providers/accounts': () => json({ items: [] }),
        '/api/v1/identities': () => json({ items: [], nextCursor: null }),
        '/api/v1/settings': (_url, init) => {
          if (init?.method === 'PUT') body = JSON.parse(String(init.body));
          return json({ items: [] });
        },
      },
    });
    const sw = await screen.findByRole('switch', { name: 'Pass assistant' });
    expect(sw).toBeChecked();
    await userEvent.setup().click(sw);
    await waitFor(() =>
      expect(body).toMatchObject({ scope: 'org:o1', values: { 'assistant.enabled': false } }),
    );
  });
});
