import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notice } from '../../lib/notice-fixtures.ts';
import { resetOutageAlert } from '../../lib/notices.ts';
import { json, membershipFixture, renderApp } from '../../lib/test-utils.tsx';

const handlers = (items: unknown[], seen: string[] = []) => ({
  '/api/v1/orgs/org-a/notices': (url: URL) => {
    seen.push(url.pathname);
    return json({ items });
  },
  '/api/v1/orgs/org-a/notices/n1/dismissal': () => new Response(null, { status: 204 }),
});

const run = (items: unknown[], seen?: string[], path = '/admin/o/org-a') =>
  renderApp(path, {
    session: 'admin',
    memberships: [membershipFixture('org-a')],
    handlers: handlers(items, seen),
  });

afterEach(() => {
  resetOutageAlert();
  vi.unstubAllGlobals();
});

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

  it('collapses on dismiss, then unmounts when the transition ends', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await run([notice('n1', { title: 'Slow exports' })]);
    const title = await screen.findByText('Slow exports');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    const wrap = title.closest('.grid') as HTMLElement;
    await waitFor(() => expect(wrap.className).toContain('grid-rows-[0fr]'));
    fireEvent.transitionEnd(wrap);
    await waitFor(() => expect(screen.queryByText('Slow exports')).toBeNull());
  });

  it('unmounts at once under reduced motion (the test default)', async () => {
    await run([notice('n1', { title: 'Slow exports' })]);
    await screen.findByText('Slow exports');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('Slow exports')).toBeNull());
  });

  it('opens the sheet with the timeline in the default zone', async () => {
    const at = Date.UTC(2026, 10, 30, 14, 31); // 6:31 AM in Los Angeles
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
    expect(await within(sheet).findByText(/6:31 AM/)).toBeInTheDocument();
  });

  it('is absent outside one organization', async () => {
    const seen: string[] = [];
    await run([notice('n1', { title: 'Slow exports' })], seen, '/admin/platform');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Slow exports')).toBeNull();
    expect(seen).toEqual([]);
  });

  it('requests no notices until the membership is confirmed', async () => {
    const seen: string[] = [];
    await renderApp('/admin/o/org-a', {
      session: 'user',
      memberships: [membershipFixture('org-b')],
      handlers: handlers([notice('n1', { title: 'Slow exports' })], seen),
    });
    await screen.findByRole('heading', { level: 1 });
    expect(seen).toEqual([]);
  });
});
