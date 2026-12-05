import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, problem, renderApp } from '../../lib/test-utils.tsx';
import { toast } from '../../ui/index.ts';
import {
  ORG,
  passSummary,
  previewsHandler,
  templateDetail,
  templateSummary,
} from './test-fixtures.ts';

const orgScope = {
  memberships: [membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug })],
  selectedOrg: ORG.id,
};

function handlers(extra: Record<string, (url: URL, init?: RequestInit) => Response>) {
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
    '/api/v1/templates/tpl1': () => json(templateDetail()),
    '/api/v1/templates/previews': previewsHandler,
    '/api/v1/connections': () => json({ items: [], nextCursor: null }),
    '/api/v1/passes/views': () => json({ items: [], revision: 0 }),
    '/api/v1/passes/bulk-runs/current': () => json({}),
    ...extra,
  };
}

const voided = (id: string) => passSummary({ id, title: `Pass ${id}`, status: 'voided' });
const active = (id: string) => passSummary({ id, title: `Pass ${id}` });

async function selectAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('checkbox', { name: 'Select all passes on this page' }));
  return screen.getByRole('region', { name: 'Selection' });
}

async function openMore(user: ReturnType<typeof userEvent.setup>, bar: HTMLElement) {
  await user.click(within(bar).getByRole('button', { name: 'More' }));
}

describe('unvoid from the selection bar', () => {
  it('is offered for voided passes, confirms, posts the ids and reports the counts', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    const info = vi.spyOn(toast, 'info');
    await renderApp('/admin/passes?status=voided', {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': () =>
          json({ items: [voided('p1'), voided('p2')], nextCursor: null, count: 2 }),
        '/api/v1/passes/bulk': (_u, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return json({ done: 1, skipped: [{ id: 'p2', code: 'PASS_REMOVED' }] });
        },
      }),
    });
    const bar = await selectAll(user);
    await openMore(user, bar);
    await user.click(await screen.findByRole('menuitem', { name: 'Unvoid' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Unvoid 2 passes?' });
    expect(
      within(ask).getByText(
        'Sync voids a pass again only when it next reports the record missing.',
      ),
    ).toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Unvoid' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ action: 'unvoid', ids: ['p1', 'p2'], orgId: ORG.id }]),
    );
    await waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        '1 pass unvoided, 1 skipped. Some were removed from Wallet and cannot be unvoided.',
      ),
    );
  });

  it('is not offered when the selection holds an active pass', async () => {
    const user = userEvent.setup();
    await renderApp('/admin/passes', {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': () =>
          json({ items: [voided('p1'), active('p2')], nextCursor: null, count: 2 }),
      }),
    });
    const bar = await selectAll(user);
    await openMore(user, bar);
    expect(await screen.findByRole('menuitem', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Unvoid' })).not.toBeInTheDocument();
  });

  it('shows the refusal in one sentence when the server asks for a connection', async () => {
    const user = userEvent.setup();
    await renderApp('/admin/passes?status=voided', {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': () => json({ items: [voided('p1')], nextCursor: null, count: 1 }),
        '/api/v1/passes/bulk': () =>
          problem(422, 'VOIDED_BY_NEEDS_CONNECTION', 'voidedBy needs connectionId.'),
      }),
    });
    const bar = await selectAll(user);
    await openMore(user, bar);
    await user.click(await screen.findByRole('menuitem', { name: 'Unvoid' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Unvoid pass?' });
    await user.click(within(ask).getByRole('button', { name: 'Unvoid' }));
    expect(
      await screen.findByText(
        'Voided by needs a connection. Filter by one connection and try again.',
      ),
    ).toBeInTheDocument();
  });

  it('starts a run for more than 100 matching, as Void does', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    await renderApp('/admin/passes?connectionId=c1&voidedBy=connection&voidedSince=5', {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': () => json({ items: [voided('p1')], nextCursor: 'c', count: 150 }),
        '/api/v1/passes/bulk-runs': (_u, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return problem(422, 'VALIDATION', 'Not available.');
        },
      }),
    });
    const bar = await selectAll(user);
    await user.click(await screen.findByRole('button', { name: 'Select all 150 matching' }));
    await openMore(user, bar);
    await user.click(await screen.findByRole('menuitem', { name: 'Unvoid' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Unvoid 150 passes?' });
    await user.click(within(ask).getByRole('button', { name: 'Unvoid' }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          action: 'unvoid',
          orgId: ORG.id,
          selection: {
            filter: { connectionId: 'c1', voidedBy: 'connection', voidedSince: 5 },
            expectCount: 150,
          },
        },
      ]),
    );
  });

  it('reads the voided-by filter from the URL and sends it to the list', async () => {
    const seen: URL[] = [];
    await renderApp('/admin/passes?connectionId=c1&voidedBy=connection&voidedSince=1700000000000', {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': (url) => {
          seen.push(url);
          return json({ items: [voided('p1')], nextCursor: null, count: 1 });
        },
      }),
    });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    const q = seen[0]?.searchParams;
    expect(q?.get('voidedBy')).toBe('connection');
    expect(q?.get('voidedSince')).toBe('1700000000000');
    expect(q?.get('connectionId')).toBe('c1');
  });
});
