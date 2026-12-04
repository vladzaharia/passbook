import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';

const org = {
  id: 'o1',
  slug: 'acme',
  name: 'Acme Gym',
  status: 'active',
  defaultIdentityId: null,
  branding: {},
  createdAt: 1,
  updatedAt: 1,
  counts: { passes: 0, templates: 0, connections: 0, apiKeys: 0 },
  countsCapped: false,
};
const request = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  kind: 'erasure',
  state: 'open',
  createdAt: 1_700_000_000_000,
  dueAt: 1_702_000_000_000,
  overdue: false,
  extended: false,
  passCount: 2,
  contactEmail: 'ana@example.com',
  note: null,
  response: null,
  declineReason: null,
  closedAt: null,
  rowVersion: 1,
  verifiedBy: null,
  phase: null,
  erasedCounts: null,
  receiptId: null,
  startsAt: null,
  ...over,
});

function list(capabilities: string[], items: unknown[]) {
  return renderApp('/admin/o/o1/privacy', {
    session: 'user',
    memberships: [membershipFixture('o1', { capabilities: capabilities as never })],
    handlers: {
      '/api/v1/orgs/o1': () => json(org),
      '/api/v1/data-requests': () => json({ items, nextCursor: null }),
    },
  });
}

describe('data requests', () => {
  it('lists requests and offers New request to a manager', async () => {
    await list(['org:read', 'org:manage'], [request()]);
    expect(await screen.findByRole('button', { name: 'New request' })).toBeInTheDocument();
    expect(await screen.findByText('ana@example.com', { exact: false })).toBeInTheDocument();
  });

  it('a reader sees requests but cannot create one', async () => {
    await list(['org:read'], [request()]);
    expect(await screen.findByText('ana@example.com', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New request' })).toBeNull();
  });

  it('an open request offers approve and decline, and approving asks first', async () => {
    renderApp('/admin/o/o1/privacy/r1', {
      session: 'user',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'org:manage'] as never })],
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        '/api/v1/data-requests/r1': () => json(request()),
      },
    });
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    await userEvent.click(approve);
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  it('a finished erasure shows its receipt', async () => {
    renderApp('/admin/o/o1/privacy/r1', {
      session: 'user',
      memberships: [membershipFixture('o1', { capabilities: ['org:read'] as never })],
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        '/api/v1/data-requests/r1': () =>
          json(request({ state: 'done', closedAt: 1_700_100_000_000, receiptId: 'rc1' })),
        '/api/v1/data-requests/r1/receipt': () =>
          json({
            receipt: {
              id: 'rc1',
              cls: 'data_request',
              kind: 'erasure',
              ranAt: 1_700_100_000_000,
              cutoffAt: null,
              policyDays: null,
              deleted: 4,
              anonymised: 1,
              verified: true,
              orgId: 'o1',
              seq: 7,
              prevMac: null,
              mac: 'b'.repeat(64),
              refsDigest: 'a'.repeat(64),
              requestId: 'r1',
            },
          }),
      },
    });
    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it.each(['passes', 'scrub', 'receipt'])(
    'an erasing request in %s shows progress',
    async (phase) => {
      renderApp('/admin/o/o1/privacy/r1', {
        session: 'user',
        memberships: [membershipFixture('o1', { capabilities: ['org:read'] as never })],
        handlers: {
          '/api/v1/orgs/o1': () => json(org),
          '/api/v1/data-requests/r1': () => json(request({ state: 'erasing', phase })),
        },
      });
      expect(
        await screen.findByText(/Waiting for Wallet|Deleting the data|Writing the receipt/),
      ).toBeInTheDocument();
    },
  );

  it('an erasure in its grace shows the time left and Withdraw', async () => {
    renderApp('/admin/o/o1/privacy/r1', {
      session: 'user',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'org:manage'] as never })],
      handlers: {
        '/api/v1/orgs/o1': () => json(org),
        '/api/v1/data-requests/r1': () =>
          json(request({ state: 'erasing', startsAt: Date.now() + 600_000 })),
      },
    });
    expect(await screen.findByText(/Deletes in/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /More/ }));
    expect(await screen.findByRole('menuitem', { name: 'Withdraw' })).toBeInTheDocument();
  });
});
