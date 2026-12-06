import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { SETUP_ITEMS, type SetupItem } from '@/shared/contracts/idp-setup.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { fixtureOperation } from '@/web/ui/operation/fixtures.test-support.ts';

const NOW = Date.now();
const status = (over: Record<string, unknown> = {}) => ({
  connected: true,
  state: 'ok',
  transport: 'service_binding',
  layout: 'v2',
  origin: 'https://id.example.test',
  mode: 'live',
  frozen: false,
  keyExpiresAt: NOW + 60 * 86_400_000,
  problems: [],
  setupBlock: [],
  issues: [],
  signup: null,
  client: null,
  budget: { snapshot: { day: 4, limit: 30 } },
  lastScimAt: NOW - 3 * 60_000,
  drift: {},
  breakerOpen: false,
  protectedMembers: true,
  ...over,
});
const items = (over: Partial<Record<SetupItem['key'], Partial<SetupItem>>> = {}): SetupItem[] =>
  SETUP_ITEMS.map((key) => ({ key, status: 'done' as const, ...over[key] }));
const op = (id: string) =>
  fixtureOperation(
    {
      kind: 'idp.setup',
      title: 'Set up Polaris ID',
      doneTitle: 'Polaris ID set up',
      failTitle: 'Could not set up Polaris ID',
      steps: [{ key: 'check', label: 'Check Polaris ID', active: 'Reading the Polaris ID setup' }],
    },
    { status: 'running', at: 'check', id },
  );

type H = (u: URL, i?: RequestInit) => Response;
const handlers = (
  over: { status?: Record<string, unknown>; list?: SetupItem[]; setup?: H } = {},
) => ({
  '/api/v1/platform/idp': () => json(status(over.status)),
  '/api/v1/platform/idp/drift': () => json({ items: [], nextCursor: null }),
  '/api/v1/platform/idp/setup':
    over.setup ?? (() => json({ mode: 'live', items: over.list ?? items() })),
  '/api/v1/operations/op-1': () => json(op('op-1')),
});
const signupNeeded = items({
  signup_settings: { status: 'needed', counts: { unverifiedUsers: 3 } },
});

describe('Polaris ID page', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('shows the absent state, not an empty page', async () => {
    await renderApp('/admin/platform/polaris-id', {
      session: 'admin',
      handlers: {
        '/api/v1/platform/idp': () => problem(503, 'IDP_UNAVAILABLE', 'Not connected.'),
      },
    });
    expect(await screen.findByText('Polaris ID is not connected')).toBeInTheDocument();
  });

  it('shows the paused banner when frozen', async () => {
    await renderApp('/admin/platform/polaris-id', {
      session: 'admin',
      handlers: handlers({ status: { frozen: true } }),
    });
    expect(await screen.findByText('Changes paused.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paused' })).toBeDisabled();
  });

  it('words an unknown issue code without showing the raw code', async () => {
    await renderApp('/admin/platform/polaris-id', {
      session: 'admin',
      handlers: handlers({
        status: {
          issues: [{ code: 'brand_new_code', role: null, severity: 'warning', fix: 'owner' }],
        },
      }),
    });
    await screen.findByRole('heading', { name: 'Polaris ID' });
    await waitFor(() => expect(screen.getByText('Overview')).toBeInTheDocument());
    expect(screen.queryByText('brand_new_code')).not.toBeInTheDocument();
  });

  it('previews on the Set up tab', async () => {
    const bodies: unknown[] = [];
    await renderApp('/admin/platform/polaris-id?tab=setup', {
      session: 'admin',
      handlers: handlers({
        list: signupNeeded,
        setup: (_u, init) => {
          if (init?.method !== 'POST') return json({ mode: 'live', items: signupNeeded });
          bodies.push(JSON.parse(String(init.body)));
          return json({ operation: op('op-1') }, 202);
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(bodies).toEqual([{ dryRun: true }]));
  });

  it('applies with the unverified count and re-asks on IDP_SETUP_UNVERIFIED', async () => {
    const bodies: Record<string, unknown>[] = [];
    let first = true;
    await renderApp('/admin/platform/polaris-id?tab=setup', {
      session: 'admin',
      handlers: handlers({
        list: signupNeeded,
        setup: (_u, init) => {
          if (init?.method !== 'POST') return json({ mode: 'live', items: signupNeeded });
          bodies.push(JSON.parse(String(init.body)));
          if (first) {
            first = false;
            return problem(409, 'IDP_SETUP_UNVERIFIED', '5 accounts must verify their email.');
          }
          return json({ operation: op('op-1') }, 202);
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/3 accounts must verify/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(within(dialog).getAllByText(/5 accounts must verify/).length).toBeGreaterThan(0),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toMatchObject({ dryRun: false, acceptUnverified: 3 });
    expect(bodies[1]).toMatchObject({ dryRun: false, acceptUnverified: 5 });
  });

  it('has no axe violations on Overview', async () => {
    const { container } = await renderApp('/admin/platform/polaris-id', {
      session: 'admin',
      handlers: handlers(),
    });
    await screen.findByRole('heading', { name: 'Polaris ID' });
    expect((await axe(container)).violations).toEqual([]);
  });
});
