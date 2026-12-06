import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type FetchHandler, json, membershipFixture, renderApp } from '../../lib/test-utils.tsx';
import { CONNECTOR, connectionDetail, ORG, templateSummary } from '../passes/test-fixtures.ts';

const membership = membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug });
const reader = membershipFixture(ORG.id, {
  orgName: ORG.name,
  orgSlug: ORG.slug,
  capabilities: ['integrations:read', 'templates:read'],
});
const HOLD = { heldAt: 1_700_000_000_000, planned: 312, live: 1040 };

function handlers(posts: unknown[]) {
  let held: typeof HOLD | null = HOLD;
  return {
    '/api/v1/orgs': () => json({ items: [ORG], nextCursor: null }),
    '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
    '/api/v1/connectors/http-json': () => json(CONNECTOR),
    '/api/v1/connections/c1': () =>
      json(connectionDetail({ voidHold: held, lastErrorCode: 'CONNECTION_VOID_HOLD' })),
    '/api/v1/connections/c1/void-hold': (_u: URL, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body)));
      held = null;
      return json({ ok: true });
    },
    '/api/v1/connections': () =>
      json({
        items: [{ ...connectionDetail({ voidHold: HOLD }), passCount: 1040 }],
        nextCursor: null,
      }),
  } satisfies Record<string, FetchHandler>;
}

const open = (posts: unknown[], memberships = [membership]) =>
  renderApp('/admin/connections/c1', {
    session: 'admin',
    memberships,
    selectedOrg: ORG.id,
    handlers: handlers(posts),
  });

describe('connection void hold', () => {
  it('shows the held counts with both actions', async () => {
    await open([]);
    expect(await screen.findByText('Sync held: 312 of 1,040 passes would be voided')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Void them' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeVisible();
  });

  it('links to the passes this connection voided', async () => {
    await open([]);
    const link = await screen.findByRole('link', { name: 'Voided by sync' });
    const href = link.getAttribute('href') ?? '';
    expect(href).toContain('connectionId=c1');
    expect(href).toContain('voidedBy=connection');
    expect(href).toContain('status=voided');
  });

  it('offers no actions to a read-only member', async () => {
    await open([], [reader]);
    await screen.findByText('Sync held: 312 of 1,040 passes would be voided');
    expect(screen.queryByRole('button', { name: 'Void them' })).not.toBeInTheDocument();
  });

  it('confirms through the dialog and posts action confirm', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];
    await open(posts);
    await user.click(await screen.findByRole('button', { name: 'Void them' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(posts).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Void' }));
    await waitFor(() => expect(posts).toEqual([{ action: 'confirm' }]));
    await waitFor(() => expect(screen.queryByText(/Sync held:/)).not.toBeInTheDocument());
  });

  it('discards with action discard and clears the warning', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];
    await open(posts);
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(posts).toEqual([{ action: 'discard' }]));
    await waitFor(() => expect(screen.queryByText(/Sync held:/)).not.toBeInTheDocument());
  });

  it('marks the row Held in the list', async () => {
    await renderApp('/admin/connections', {
      session: 'admin',
      memberships: [membership],
      selectedOrg: ORG.id,
      handlers: handlers([]),
    });
    expect(await screen.findByText('Held')).toBeVisible();
  });
});
