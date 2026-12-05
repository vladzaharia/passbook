import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('search takes spaces, shows them as typed and asks once per pause', async () => {
    const { handlers: h, seen } = handlers({ history: [incident('h1')] });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    const box = await screen.findByRole('searchbox', { name: 'Search incidents' });
    await userEvent.setup().type(box, 'doors down');
    expect(box).toHaveValue('doors down');
    await waitFor(() =>
      expect(seen.some((u) => u.searchParams.get('q') === 'doors down')).toBe(true),
    );
    expect(box).toHaveValue('doors down');
    const asked = seen.filter((u) => u.searchParams.get('q')).map((u) => u.searchParams.get('q'));
    expect(asked).toEqual(['doors down']);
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

describe('incidents page, where it shows', () => {
  const cardOf = async (title: string) =>
    (await screen.findByRole('link', { name: title })).closest('li') as HTMLElement;
  const chips = (card: HTMLElement) =>
    within(within(card).getByRole('list', { name: 'Shown on' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);

  it('an open Outage on Scanning shows all three', async () => {
    const { handlers: h } = handlers({
      open: [live('o1', { title: 'Doors down', impact: 'outage', component: 'scanning' })],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    expect(chips(await cardOf('Doors down'))).toEqual([
      'Public status page',
      'Console banner',
      'Scanners',
    ]);
  });

  it('a targeted incident shows no Public chip', async () => {
    const { handlers: h } = handlers({
      open: [
        live('o1', {
          title: 'Two orgs',
          audience: 'orgs',
          orgs: [{ id: 'a', name: 'A' }],
          impact: 'degraded',
          component: 'scanning',
        }),
      ],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    expect(chips(await cardOf('Two orgs'))).toEqual(['Console banner', 'Scanners']);
  });

  it('an Email Notice shows no Scanners chip', async () => {
    const { handlers: h } = handlers({
      open: [live('o1', { title: 'Mail slow', impact: 'notice', component: 'email' })],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    expect(chips(await cardOf('Mail slow'))).toEqual(['Public status page', 'Console banner']);
  });
});

describe('incidents page, limits', () => {
  it('asks for 50 open incidents and shows N+ when there is a next page', async () => {
    const seen: URL[] = [];
    await renderApp('/admin/platform/incidents', {
      session: 'admin',
      handlers: {
        [API]: (url: URL) => {
          seen.push(url);
          return url.searchParams.get('state') === 'open'
            ? json({ items: [live('o1')], nextCursor: 'more' })
            : json({ items: [], nextCursor: null });
        },
      },
    });
    expect(await screen.findByText('1+ open')).toBeInTheDocument();
    const open = seen.find((u) => u.searchParams.get('state') === 'open');
    expect(open?.searchParams.get('limit')).toBe('50');
  });

  it('shows N+ on the Status line when the open query has a next page', async () => {
    await renderApp('/admin/status', {
      session: 'admin',
      handlers: {
        [API]: (url: URL) =>
          json({
            items: url.searchParams.get('state') === 'open' ? [live('o1'), live('o2')] : [],
            nextCursor: url.searchParams.get('state') === 'open' ? 'more' : null,
          }),
        '/api/v1/status': () => json(statusOk),
        '/api/v1/status/workflows': () => json({ items: [], nextCursor: null }),
      },
    });
    expect(await screen.findByText('2+ incidents open')).toBeInTheDocument();
  });

  it('drops a repeated id when History pages are joined, keeping the later one', async () => {
    const user = userEvent.setup();
    const { handlers: h } = handlers({
      history: [incident('h1', { title: 'Old copy' })],
      next: 'c2',
    });
    await renderApp('/admin/platform/incidents', {
      session: 'admin',
      handlers: {
        [API]: (url: URL) =>
          url.searchParams.get('cursor')
            ? json({ items: [incident('h1', { title: 'New copy' })], nextCursor: null })
            : (h[API] as (u: URL) => Response)(url),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('New copy')).toBeInTheDocument();
    expect(screen.queryByText('Old copy')).toBeNull();
  });

  it('truncates a search over 80 characters instead of dropping it', async () => {
    const { handlers: h, seen } = handlers({ history: [incident('h1')] });
    await renderApp(`/admin/platform/incidents?q=${'x'.repeat(100)}`, {
      session: 'admin',
      handlers: h,
    });
    await waitFor(() =>
      expect(seen.some((u) => u.searchParams.get('q') === 'x'.repeat(80))).toBe(true),
    );
  });
});

describe('incidents page, clock', () => {
  afterEach(() => vi.useRealTimers());

  it('ticks once a minute, so a resolved incident leaves the banner window on a long-open tab', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    const { handlers: h } = handlers({
      history: [
        incident('h1', {
          resolvedAt: NOW - 23.5 * HOUR,
          updatedAt: NOW - 23.5 * HOUR,
          audience: 'orgs',
        }),
      ],
    });
    await renderApp('/admin/platform/incidents', { session: 'admin', handlers: h });
    const row = (await screen.findByRole('link', { name: 'Incident h1' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByRole('img', { name: 'Console banner' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(31 * 60_000);
    });
    expect(within(row).queryByRole('img', { name: 'Console banner' })).toBeNull();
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
