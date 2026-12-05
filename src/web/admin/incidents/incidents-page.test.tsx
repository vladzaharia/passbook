import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PLATFORM_NAV } from '@/web/lib/nav.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';

const HOUR = 3_600_000;
const NOW = Date.now();

const incident = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Incident ${id}`,
  note: `Note ${id}`,
  component: 'api',
  impact: 'degraded',
  status: 'resolved',
  startedAt: NOW - 30 * HOUR,
  updatedAt: NOW - 28 * HOUR,
  resolvedAt: NOW - 28 * HOUR,
  titleEditedAt: null,
  withdrawnAt: null,
  audience: 'all',
  orgs: [],
  updates: [
    {
      id: `u${id}`,
      status: 'resolved',
      impact: 'degraded',
      body: `Latest ${id}`,
      postedAt: NOW - 28 * HOUR,
      editedAt: null,
      postedBy: null,
      postedByLabel: null,
    },
  ],
  ...over,
});
const live = (id: string, over: Record<string, unknown> = {}) =>
  incident(id, { status: 'identified', resolvedAt: null, updatedAt: NOW - HOUR, ...over });

const API = '/api/v1/status/incidents';
const statusOk = {
  overall: 'verified',
  build: { id: 'a', tag: 'v1', timestamp: null },
  components: [],
};

interface Setup {
  open?: unknown[];
  history?: unknown[];
  next?: string | null;
}
function handlers({ open = [], history = [], next = null }: Setup) {
  const seen: URL[] = [];
  return {
    seen,
    handlers: {
      [API]: (url: URL) => {
        seen.push(url);
        if (url.searchParams.get('state') === 'open')
          return json({ items: open, nextCursor: null });
        if (url.searchParams.get('cursor'))
          return json({ items: [incident('h9')], nextCursor: null });
        return json({ items: history, nextCursor: next });
      },
    },
  };
}

describe('incidents page', () => {
  it('shows open incidents as cards and the rest as history', async () => {
    const { handlers: h } = handlers({
      open: [live('o1', { impact: 'outage', title: 'API requests failing' })],
      history: [incident('h1'), incident('h2', { withdrawnAt: NOW - HOUR })],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    const card = (await screen.findByRole('link', { name: 'API requests failing' })).closest('li');
    expect(card).not.toBeNull();
    expect(within(card as HTMLElement).getByText('Identified')).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText('Outage')).toBeInTheDocument();
    expect(screen.getByText('1 open')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Incident history' });
    expect(within(table).getByText('Incident h1')).toBeInTheDocument();
    expect(within(table).getByText('Lasted 2 h')).toBeInTheDocument();
    expect(screen.getByText('Pacific time')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New incident' })).toHaveAttribute(
      'href',
      '/admin/platform/incidents/new',
    );
  });

  it('marks a withdrawn row, struck through', async () => {
    const { handlers: h } = handlers({
      history: [incident('h2', { withdrawnAt: NOW - HOUR })],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    const link = await screen.findByRole('link', { name: 'Incident h2' });
    expect(link.className).toContain('line-through');
    expect(
      within(link.closest('tr') as HTMLElement).getAllByText('Withdrawn').length,
    ).toBeGreaterThan(0);
  });

  it('asks History for closed incidents, so an open one is not repeated', async () => {
    const { handlers: h, seen } = handlers({ open: [live('o1')], history: [incident('h1')] });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    const table = await screen.findByRole('table', { name: 'Incident history' });
    expect(within(table).queryByText('Incident o1')).toBeNull();
    expect(within(table).getByText('Incident h1')).toBeInTheDocument();
    const states = seen.map((u) => u.searchParams.get('state'));
    expect(states).toContain('closed');
    expect(states.filter((s) => s !== 'open' && s !== 'closed')).toEqual([]);
  });

  it('appends the next page on Load more', async () => {
    const { handlers: h, seen } = handlers({ history: [incident('h1')], next: 'c2' });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Incident h9')).toBeInTheDocument();
    expect(screen.getByText('Incident h1')).toBeInTheDocument();
    expect(seen.some((u) => u.searchParams.get('cursor') === 'c2')).toBe(true);
  });

  it.each([
    ['State', 'Resolved', 'state', 'resolved'],
    ['Impact', 'Outage', 'impact', 'outage'],
    ['Component', 'Whole service', 'component', 'all'],
    ['Audience', 'Organizations', 'audience', 'orgs'],
  ])(
    '%s filter writes its search param and reaches the request',
    async (label, option, key, value) => {
      const { handlers: h, seen } = handlers({ history: [incident('h1')] });
      const { router } = await renderApp('/admin/platform/incidents', {
        session: 'admin',
        handlers: h,
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('combobox', { name: new RegExp(`^${label}:`) }));
      await user.click(await screen.findByRole('option', { name: option }));
      await waitFor(() =>
        expect((router.state.location.search as Record<string, unknown>)[key]).toBe(value),
      );
      await waitFor(() => expect(seen.some((u) => u.searchParams.get(key) === value)).toBe(true));
    },
  );

  it('search writes q and reaches the request', async () => {
    const { handlers: h, seen } = handlers({ history: [incident('h1')] });
    const { router } = await renderApp('/admin/platform/incidents', {
      session: 'admin',
      handlers: h,
    });
    await userEvent
      .setup()
      .type(await screen.findByRole('searchbox', { name: 'Search incidents' }), 'push');
    await waitFor(() => expect((router.state.location.search as { q?: string }).q).toBe('push'));
    await waitFor(() => expect(seen.some((u) => u.searchParams.get('q') === 'push')).toBe(true));
  });

  it('says all clear with the last resolution when nothing is open', async () => {
    const { handlers: h } = handlers({ history: [incident('h1')] });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    expect(await screen.findByText('All clear')).toBeInTheDocument();
    expect(screen.getByText(/^Last incident resolved /)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Incident history' })).toBeInTheDocument();
  });

  it('shows one empty state at first use', async () => {
    const { handlers: h } = handlers({});
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    expect(await screen.findByText('No incidents yet')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('History')).toBeNull();
  });
});

describe('status page incident line', () => {
  it('shows the count and a link only while something is open, and no incident card', async () => {
    const { handlers: h } = handlers({ open: [live('o1'), live('o2')] });
    await renderApp('/admin/status', {
      session: 'admin',
      handlers: {
        ...h,
        '/api/v1/status': () => json(statusOk),
        '/api/v1/status/workflows': () => json({ items: [], nextCursor: null }),
      },
    });
    expect(await screen.findByText('2 incidents open')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View incidents/ })).toHaveAttribute(
      'href',
      '/admin/platform/incidents',
    );
    expect(screen.queryByText('Public incident notes')).toBeNull();
  });

  it('renders nothing when none are open', async () => {
    const { handlers: h, seen } = handlers({});
    await renderApp('/admin/status', {
      session: 'admin',
      handlers: {
        ...h,
        '/api/v1/status': () => json(statusOk),
        '/api/v1/status/workflows': () => json({ items: [], nextCursor: null }),
      },
    });
    await screen.findByRole('region', { name: 'Overall status' });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(screen.queryByRole('region', { name: 'Open incidents' })).toBeNull();
    expect(screen.queryByText('Public incident notes')).toBeNull();
  });
});

describe('navigation', () => {
  it('lists Incidents right after Status', () => {
    const labels = PLATFORM_NAV.flat().map((i) => i.label);
    expect(labels[labels.indexOf('Status') + 1]).toBe('Incidents');
  });
});
