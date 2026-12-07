import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';

const empty = () => json({ items: [], nextCursor: null });
const request = {
  id: 'h1',
  sessionId: 'session-1',
  zoneId: null,
  requesterScannerId: 's1',
  requesterStaffId: null,
  requesterRole: null,
  requesterClass: 'scan',
  kind: 'help',
  topic: 'scanner_help',
  needs: 'desk',
  requestHash: null,
  passId: null,
  scanId: null,
  reasonCode: null,
  actionId: null,
  amount: null,
  max: null,
  state: 'handled',
  level: 'normal',
  raisedAt: 1_800_000_000_000,
  expiresAt: 1_800_000_060_000,
  claimedByStaffId: null,
  claimedByScannerId: null,
  claimedAt: null,
  decidedByStaffId: null,
  decidedByScannerId: null,
  decidedAt: null,
  denyReason: null,
  resolvedBy: null,
  grantExpiresAt: null,
  usedScanId: null,
  version: 1,
  noteCount: 1,
};

describe('help log', () => {
  it('lists requests with their notes', async () => {
    const session = structuredClone(managedSession);
    await renderApp('/admin/scanning/sessions/session-1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' })],
      selectedOrg: 'o1',
      handlers: {
        '/api/v1/scan-setups': empty,
        '/api/v1/templates/eligible': empty,
        '/api/v1/scan-events': empty,
        '/api/v1/scanning-sessions': () => json({ items: [session], nextCursor: null }),
        '/api/v1/scanning-sessions/session-1': () => json(session),
        '/api/v1/scan-help/h1': () =>
          json({
            request,
            card: { holder: null, passLabel: null, photoUrl: null },
            notes: [
              {
                id: 'n1',
                at: 1_800_000_010_000,
                body: 'Guest lost their phone',
                by: 'Sam',
                side: 'requester',
                inFlight: false,
              },
            ],
          }),
        '/api/v1/scan-help': () => json({ items: [request], nextCursor: null }),
      },
    });
    expect(await screen.findByText('Help requests')).toBeInTheDocument();
    expect(await screen.findByText('Guest lost their phone')).toBeInTheDocument();
  });
});
