import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatDateTime, formatDay } from '@/web/lib/format.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { BASE, handlers, versionResponse } from './test-kit.ts';

const item = (version: number, status: 'draft' | 'published') => ({
  version,
  status,
  createdAt: 1_700_000_000_000 + version,
  publishedAt: status === 'published' ? 1_700_000_000_000 + version : null,
});

const withItems = (items: ReturnType<typeof item>[]) => ({
  ...handlers,
  [BASE]: () => json({ items, nextCursor: null }),
  [`${BASE}/3`]: () => versionResponse(3, 'published', 12),
  [`${BASE}/3/diff`]: () => json({ version: 3, against: 2, changes: [] }),
  [`${BASE}/2/diff`]: () => json({ version: 2, against: 1, changes: [] }),
});

describe('catalog index page', () => {
  it('shows the draft card and the live card with its plans', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: {
        ...handlers,
        [`${BASE}/2/diff`]: () =>
          json({
            version: 2,
            against: 1,
            changes: [{ path: 'planValues.starter.templates', before: 10, after: 12 }],
          }),
      },
    });
    const draft = await screen.findByRole('link', { name: 'Version 2' });
    expect(draft).toHaveAttribute('href', '/admin/platform/catalog/2');
    const live = await screen.findByRole('link', { name: 'Version 1' });
    expect(live).toHaveAttribute('href', '/admin/platform/catalog/1');
    expect(await screen.findByText('1 change')).toBeInTheDocument();
    expect(screen.getByText(`Published ${formatDateTime(1)}`)).toBeInTheDocument();
    expect(screen.getByText(`Started ${formatDay(2)}`)).toBeInTheDocument();
    const plans = await screen.findByRole('list', { name: 'Plans' });
    expect(within(plans).getByText('Admit One')).toBeInTheDocument();
    expect(within(plans).getByText('Season Pass')).toBeInTheDocument();
    expect(within(plans).queryByText('Legacy')).toBeNull();
    expect(screen.queryByText('Earlier versions')).toBeNull();
  });

  it('shows no draft card without a draft and offers a new one', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: withItems([item(3, 'published')]),
    });
    expect(await screen.findByRole('link', { name: 'Version 3' })).toBeInTheDocument();
    expect(screen.queryByText('Draft')).toBeNull();
    expect(screen.getByRole('button', { name: 'New draft' })).toBeInTheDocument();
  });

  it('names the newest published version live and lists the older ones as rows', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: withItems([item(3, 'published'), item(2, 'published'), item(1, 'published')]),
    });
    expect(await screen.findByRole('link', { name: 'Version 3' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Earlier versions' });
    const links = within(list).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/admin/platform/catalog/2',
      '/admin/platform/catalog/1',
    ]);
    expect(screen.getByRole('link', { name: 'Version 3' })).toHaveAttribute(
      'href',
      '/admin/platform/catalog/3',
    );
    expect(within(links[0] as HTMLElement).getByText(formatDay(1_700_000_000_002))).toBeVisible();
    expect(within(links[1] as HTMLElement).getByText(formatDay(1_700_000_000_001))).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Earlier versions' })).toBeInTheDocument();
    expect(screen.getAllByText(/^Published /)).toHaveLength(1);
  });

  it('shows an empty state with the new draft action', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: withItems([]),
    });
    expect(await screen.findByText('No versions yet.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'New draft' })).toHaveLength(1);
  });

  it('shows the error state when the versions fail to load', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: { ...handlers, [BASE]: () => problem(500, 'internal', 'Boom') },
    });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Version/ })).toBeNull();
  });

  it('keeps the page working without a plan list when the live detail fails', async () => {
    await renderApp('/admin/platform/catalog', {
      session: 'admin',
      handlers: {
        ...withItems([item(3, 'published')]),
        [`${BASE}/3`]: () => problem(500, 'internal', 'Boom'),
      },
    });
    expect(await screen.findByRole('link', { name: 'Version 3' })).toBeInTheDocument();
    await screen.findByText(`Published ${formatDateTime(1_700_000_000_003)}`);
    expect(screen.queryByRole('list', { name: 'Plans' })).toBeNull();
  });
});
