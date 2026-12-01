import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { notice } from '../../lib/notice-fixtures.ts';
import { resetOutageAlert } from '../../lib/notices.ts';
import { json, membershipFixture, renderApp } from '../../lib/test-utils.tsx';

const handlers = (items: unknown[], seen: string[] = []) => ({
  '/api/v1/orgs/org-a/notices': (url: URL) => {
    seen.push(url.pathname);
    return json({ items });
  },
  '/api/v1/orgs/org-a/notices/n1/dismissal': () => new Response(null, { status: 204 }),
  '/api/v1/settings': () =>
    json({
      items: [
        {
          scope: 'org:org-a',
          key: 'org.timeZone',
          value: 'Asia/Tokyo',
          source: 'org',
          updatedAt: 1,
          updatedBy: null,
        },
      ],
      configRevision: 1,
    }),
});

const run = (items: unknown[], seen?: string[], path = '/admin/o/org-a') =>
  renderApp(path, {
    session: 'admin',
    memberships: [membershipFixture('org-a')],
    handlers: handlers(items, seen),
  });

afterEach(() => resetOutageAlert());

describe('notice banner', () => {
  it('shows the pick with a View action and a dismiss for a degraded note', async () => {
    await run([notice('n1', { title: 'Wallet pass updates delayed', status: 'identified' })]);
    const banner = await screen.findByText('Wallet pass updates delayed');
    const bar = banner.closest('[data-banner]') as HTMLElement;
    expect(bar).toHaveAttribute('data-banner', 'incident-degraded');
    expect(within(bar).getByRole('button', { name: 'View' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('offers no dismiss on an open outage and alerts the first time', async () => {
    await run([
      notice('n1', { title: 'Scan check-in unavailable', impact: 'outage', dismissible: false }),
    ]);
    const bar = (await screen.findByText('Scan check-in unavailable')).closest(
      '[data-banner]',
    ) as HTMLElement;
    expect(bar).toHaveAttribute('role', 'alert');
    expect(within(bar).queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('dismisses at once', async () => {
    await run([notice('n1', { title: 'Slow exports' })]);
    await screen.findByText('Slow exports');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('Slow exports')).toBeNull());
  });

  it('opens the sheet with the timeline in the org zone', async () => {
    const at = Date.UTC(2026, 10, 30, 14, 31); // 23:31 in Tokyo
    await run([
      notice('n1', {
        title: 'Scan check-in unavailable',
        updatedAt: at,
        updates: [
          {
            id: 'u',
            status: 'investigating',
            impact: 'degraded',
            body: 'Scans time out.',
            postedAt: at,
            editedAt: null,
          },
        ],
      }),
    ]);
    await screen.findByText('Scan check-in unavailable');
    await userEvent.click(screen.getByRole('button', { name: 'View' }));
    const sheet = await screen.findByRole('dialog', { name: 'Notices' });
    expect(within(sheet).getByText('Scans time out.')).toBeInTheDocument();
    expect(await within(sheet).findByText(/11:31 PM/)).toBeInTheDocument();
  });

  it('is absent outside one organization', async () => {
    const seen: string[] = [];
    await run([notice('n1', { title: 'Slow exports' })], seen, '/admin/platform');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Slow exports')).toBeNull();
    expect(seen).toEqual([]);
  });
});
