// The machine's zone is set before any formatter is built: the page must still read Pacific.
vi.hoisted(() => {
  process.env.TZ = 'Asia/Tokyo';
});

import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { json, renderApp } from '@/web/lib/test-utils.tsx';

// 2026-11-05 02:30 UTC = Nov 4, 6:30 PM Pacific (Nov 5, 11:30 AM in Tokyo).
const AT = Date.UTC(2026, 10, 5, 2, 30);

const row = (id: string, over: Record<string, unknown>) => ({
  id,
  title: `Incident ${id}`,
  note: 'Note',
  component: 'api',
  impact: 'degraded',
  status: 'resolved',
  startedAt: AT - 3_600_000,
  updatedAt: AT,
  resolvedAt: AT,
  titleEditedAt: null,
  withdrawnAt: null,
  audience: 'all',
  orgs: [],
  updates: [],
  ...over,
});

describe('incident times', () => {
  it('read in Pacific time, not the browser zone', async () => {
    expect(new Date(AT).getHours()).toBe(11);
    await renderApp('/admin/platform/incidents', {
      session: 'admin',
      handlers: {
        '/api/v1/status/incidents': (url: URL) =>
          json({
            items:
              url.searchParams.get('state') === 'open'
                ? [row('o1', { status: 'identified', resolvedAt: null })]
                : [row('h1', {})],
            nextCursor: null,
          }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Incident history' });
    expect(within(table).getByText('Nov 4, 2026, 6:30 PM')).toBeInTheDocument();
    expect(screen.getByText('Updated 6:30 PM')).toBeInTheDocument();
  });
});
