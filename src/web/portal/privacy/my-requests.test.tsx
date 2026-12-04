import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
  startsAt: null,
  timeZone: 'America/Los_Angeles',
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
      '/api/v1/me/data-requests/orgs': () => json({ items: [{ orgId: 'o2', name: 'Far Gym' }] }),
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

  it('offers Download on a finished export and Withdraw inside the erasure grace', async () => {
    await setup([
      mine({ id: 'd2', state: 'done', closedAt: 1_700_100_000_000, exportReady: true }),
      mine({ id: 'd3', kind: 'erasure', state: 'erasing', startsAt: Date.now() + 600_000 }),
    ]);
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Withdraw request to Acme Gym/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Deletes in/)).toBeInTheDocument();
  });

  it('shows the grace end in the org time zone', async () => {
    const now = Date.UTC(2026, 11, 3, 20, 0, 0);
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await setup([
        mine({
          id: 'd4',
          kind: 'erasure',
          state: 'erasing',
          startsAt: now + 600_000,
          timeZone: 'Europe/Berlin',
        }),
      ]);
      expect(await screen.findByText(/Deletes in.*9:10/)).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it('lists the orgs the server names, not the loaded passes', async () => {
    await setup([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for data' }));
    await userEvent.click(await screen.findByRole('combobox', { name: /Organization/ }));
    expect(await screen.findByRole('option', { name: 'Far Gym' })).toBeInTheDocument();
  });
});
