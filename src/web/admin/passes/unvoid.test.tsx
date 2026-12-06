import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FORBIDDEN_MESSAGE } from '@/shared/copy/states.ts';
import { dismissStepUp, stepUpState } from '../../lib/step-up.ts';
import { json, membershipFixture, problem, renderApp } from '../../lib/test-utils.tsx';
import { toast } from '../../ui/index.ts';
import {
  connectionDetail,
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
        'Sync voids a pass again only when it next reports the record missing. Prints stay void.',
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
      await screen.findByText('Choose one connection first, then try again.'),
    ).toBeInTheDocument();
  });

  const FILTERED = '/admin/passes?connectionId=c1&voidedBy=connection&voidedSince=5';
  const unvoidRun = (state: string, done: number) => ({
    id: 'run1',
    orgId: ORG.id,
    action: 'unvoid',
    state,
    total: 150,
    done,
    skipped: 0,
    skippedBy: {},
    stopRequested: false,
    createdAt: 1,
    finishedAt: null,
    code: null,
  });

  async function pick(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
    const trigger = () => screen.queryByRole('combobox', { name: new RegExp(`^${label}:`) });
    if (!trigger()) await user.click(await screen.findByRole('button', { name: /Filters/ }));
    await user.click(await screen.findByRole('combobox', { name: new RegExp(`^${label}`) }));
    await user.click(await screen.findByRole('option', { name: option }));
  }

  async function startRun(
    user: ReturnType<typeof userEvent.setup>,
    start: (init?: RequestInit) => Response,
  ) {
    await renderApp(FILTERED, {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': () => json({ items: [voided('p1')], nextCursor: 'c', count: 150 }),
        '/api/v1/passes/bulk-runs': (_u, init) => start(init),
        '/api/v1/passes/bulk-runs/run1': () => json(unvoidRun('running', 40)),
      }),
    });
    const bar = await selectAll(user);
    await user.click(await screen.findByRole('button', { name: 'Select all 150 matching' }));
    await openMore(user, bar);
    await user.click(await screen.findByRole('menuitem', { name: 'Unvoid' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Unvoid 150 passes?' });
    await user.click(within(ask).getByRole('button', { name: 'Unvoid' }));
  }

  it('starts a run for more than 100 matching and shows its progress', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    await startRun(user, (init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return json(unvoidRun('queued', 0), 202);
    });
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
    expect(await screen.findByText('Unvoiding 40 of 150')).toBeInTheDocument();
  });

  it.each([
    [409, 'BULK_RUN_ACTIVE', 'Wait for the current bulk run to finish, then try again.'],
    [403, 'FORBIDDEN', FORBIDDEN_MESSAGE],
    [422, 'VALIDATION', 'These passes cannot be unvoided. Reload the page and try again.'],
  ])('says one sentence when the run is refused with %i', async (status, code, sentence) => {
    const user = userEvent.setup();
    await startRun(user, () => problem(status, code, 'Raw server text.'));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText('Raw server text.')).not.toBeInTheDocument();
  });

  describe('refused inline, for 100 passes or fewer', () => {
    afterEach(dismissStepUp);

    async function refuse(
      action: 'Void' | 'Unvoid',
      refusal: () => Response,
      user: ReturnType<typeof userEvent.setup>,
    ) {
      const unvoid = action === 'Unvoid';
      await renderApp(unvoid ? '/admin/passes?status=voided' : '/admin/passes', {
        session: 'admin',
        ...orgScope,
        handlers: handlers({
          '/api/v1/passes': () =>
            json({ items: [unvoid ? voided('p1') : active('p1')], nextCursor: null, count: 1 }),
          '/api/v1/passes/bulk': refusal,
        }),
      });
      const bar = await selectAll(user);
      if (unvoid) {
        await openMore(user, bar);
        await user.click(await screen.findByRole('menuitem', { name: 'Unvoid' }));
      } else {
        await user.click(within(bar).getByRole('button', { name: 'Void' }));
      }
      const ask = await screen.findByRole('alertdialog', { name: `${action} pass?` });
      await user.click(within(ask).getByRole('button', { name: action }));
      return ask;
    }

    it.each(['Void', 'Unvoid'] as const)(
      '%s: a 403 says only that access is missing',
      async (action) => {
        const user = userEvent.setup();
        const ask = await refuse(action, () => problem(403, 'FORBIDDEN', 'Raw.'), user);
        expect(await within(ask).findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
        expect(screen.queryByText(/may already have been processed/)).not.toBeInTheDocument();
      },
    );

    it.each(['Void', 'Unvoid'] as const)(
      '%s: a sign-in request shows no message of its own',
      async (action) => {
        const user = userEvent.setup();
        const ask = await refuse(action, () => problem(403, 'STEP_UP_REQUIRED', 'Sign in.'), user);
        // The step-up dialog is the message; it takes over the page.
        await waitFor(() => expect(stepUpState().phase).not.toBe('idle'));
        expect(within(ask).queryByText(FORBIDDEN_MESSAGE)).not.toBeInTheDocument();
        expect(within(ask).queryByText(/may already have been processed/)).not.toBeInTheDocument();
        expect(within(ask).queryByText('Sign in.')).not.toBeInTheDocument();
      },
    );

    it.each(['Void', 'Unvoid'] as const)('%s: an active run gets one sentence', async (action) => {
      const user = userEvent.setup();
      const ask = await refuse(action, () => problem(409, 'BULK_RUN_ACTIVE', 'Raw.'), user);
      expect(
        await within(ask).findByText('Wait for the current bulk run to finish, then try again.'),
      ).toBeInTheDocument();
    });

    it('Unvoid: a 422 with its own code keeps the server detail', async () => {
      const user = userEvent.setup();
      const ask = await refuse(
        'Unvoid',
        () => problem(422, 'MATCH_TOO_BROAD', 'Narrow the filter.'),
        user,
      );
      expect(await within(ask).findByText('Narrow the filter.')).toBeInTheDocument();
    });

    it('Unvoid: a generic validation 422 says the passes cannot be unvoided', async () => {
      const user = userEvent.setup();
      const ask = await refuse('Unvoid', () => problem(422, 'VALIDATION', 'Raw.'), user);
      expect(
        await within(ask).findByText(
          'These passes cannot be unvoided. Reload the page and try again.',
        ),
      ).toBeInTheDocument();
    });
  });

  it('drops voidedBy and voidedSince when the connection filter goes back to Any', async () => {
    const user = userEvent.setup();
    const seen: URL[] = [];
    await renderApp(FILTERED, {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/connections': () =>
          json({ items: [{ ...connectionDetail(), passCount: 1 }], nextCursor: null }),
        '/api/v1/passes': (url) => {
          seen.push(url);
          return json({ items: [voided('p1')], nextCursor: null, count: 1 });
        },
      }),
    });
    await screen.findByText('Pass p1');
    await pick(user, 'Connection', 'Any');
    await waitFor(() => {
      const last = seen.at(-1)?.searchParams;
      expect(last?.has('connectionId')).toBe(false);
      expect(last?.has('voidedBy')).toBe(false);
      expect(last?.has('voidedSince')).toBe(false);
    });
  });

  it('shows voidedSince as a filter that clears on its own', async () => {
    const user = userEvent.setup();
    const seen: URL[] = [];
    await renderApp(FILTERED, {
      session: 'admin',
      ...orgScope,
      handlers: handlers({
        '/api/v1/passes': (url) => {
          seen.push(url);
          return json({ items: [voided('p1')], nextCursor: null, count: 1 });
        },
      }),
    });
    await screen.findByText('Pass p1');
    await pick(user, 'Voided since', 'Any time');
    await waitFor(() => {
      const last = seen.at(-1)?.searchParams;
      expect(last?.has('voidedSince')).toBe(false);
      expect(last?.get('voidedBy')).toBe('connection');
    });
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
