import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '../../lib/test-utils.tsx';

const mine = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  orgId: 'o1',
  orgName: 'Acme Gym',
  kind: 'export',
  state: 'open',
  createdAt: 1_700_000_000_000,
  dueAt: 1_702_000_000_000,
  closedAt: null,
  exportReady: false,
  ...over,
});

function setup(items: unknown[]) {
  return renderApp('/account', {
    session: 'user',
    handlers: {
      '/api/v1/me/emails': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/sessions': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/passes': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/data-requests': () => json({ items }),
    },
  });
}

describe('my data requests', () => {
  it('lists the holder requests with withdraw on an open one', async () => {
    await setup([mine(), mine({ id: 'd2', state: 'done', closedAt: 1_700_100_000_000 })]);
    expect(await screen.findAllByText('Acme Gym')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /Withdraw/ })).toHaveLength(1);
  });

  it('shows an empty state and opens the ask dialog', async () => {
    await setup([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for data' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
