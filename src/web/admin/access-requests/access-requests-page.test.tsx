import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { handlers, summary } from './kit.tsx';
import { parseAccessRequestsSearch } from './search.ts';

describe('parseAccessRequestsSearch', () => {
  it('keeps known states and drops blanks', () => {
    expect(parseAccessRequestsSearch({ state: 'declined', q: ' ada ' })).toEqual({
      state: 'declined',
      q: 'ada',
    });
    expect(parseAccessRequestsSearch({ state: 'pending', q: ' ' })).toEqual({
      state: undefined,
      q: undefined,
    });
  });
});

describe('Access requests page', () => {
  it('lists pending requests with no time zone and the repeat count', async () => {
    const urls: string[] = [];
    await renderApp(
      '/admin/platform/access-requests',
      handlers({
        '/api/v1/platform/access-requests': (u: URL) => {
          urls.push(u.search);
          return json({
            items: [summary({ submitCount: 3 })],
            nextCursor: null,
            pending: 1,
          });
        },
      }),
    );
    const link = await screen.findByRole('link', { name: 'Maya Chen' });
    expect(link).toHaveAttribute('href', '/admin/platform/access-requests/r1');
    const row = link.closest('tr') as HTMLElement;
    expect(within(row).getByText('Acme Gym')).toBeInTheDocument();
    expect(within(row).getByText('×3')).toBeInTheDocument();
    expect(within(row).getByText('Pending')).toBeInTheDocument();
    expect(row.textContent).not.toMatch(/America\//);
    expect(urls[0]).toContain('state=pending');
  });

  it('asks for the chosen state', async () => {
    const urls: string[] = [];
    await renderApp(
      '/admin/platform/access-requests',
      handlers({
        '/api/v1/platform/access-requests': (u: URL) => {
          urls.push(u.search);
          return json({ items: [], nextCursor: null, pending: 0 });
        },
      }),
    );
    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
    const ui = userEvent.setup();
    await ui.click(screen.getByRole('radio', { name: 'Declined' }));
    await screen.findByText('No declined requests');
    expect(urls.some((s) => s.includes('state=declined'))).toBe(true);
  });
});
