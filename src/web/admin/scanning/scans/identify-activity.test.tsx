import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';

const member = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
const empty = () => json({ items: [], nextCursor: null });
const identify = {
  id: 'id-1',
  at: 1_800_000_000_000,
  kind: 'identify',
  outcome: 'identified',
  reason: null,
  via: 'lookup',
  method: 'manual',
  passId: 'pass-1',
  templateId: null,
  scannerId: 's1',
  scannerName: 'Front door',
  usedScanId: null,
  passTitle: 'Anna Lee',
  templateName: null,
  staffId: null,
  staffName: 'Sam K.',
  apiKeyId: null,
  helpRequestId: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  resetModeForTests();
});

describe('Activity Look ups', () => {
  it('asks for kind=all and opens a Look up row from its detail', async () => {
    const requests: URL[] = [];
    await renderApp('/admin/scanning?tab=activity&kind=all&range=30d', {
      session: 'admin',
      memberships: [member],
      selectedOrg: 'o1',
      handlers: {
        '/api/v1/scan-setups': empty,
        '/api/v1/scanning-sessions': empty,
        '/api/v1/scan-events': empty,
        '/api/v1/scans': (url) => {
          requests.push(url);
          return json({ items: [identify], nextCursor: null });
        },
        '/api/v1/scans/identifies/id-1': () => json(identify),
      },
    });
    expect(await screen.findByText('Anna Lee')).toBeInTheDocument();
    expect(screen.getByText('Found')).toBeInTheDocument();
    expect(requests[0]?.searchParams.get('kind')).toBe('all');
    await userEvent.click(
      screen.getByRole('img', { name: 'Look up' }).closest('button') as HTMLElement,
    );
    expect(await screen.findByRole('dialog', { name: 'Look up' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Sam K.').length).toBeGreaterThan(0));
  });

  it('words the empty state and caption by what is shown', async () => {
    await renderApp('/admin/scanning?tab=activity&kind=identify&range=30d', {
      session: 'admin',
      memberships: [member],
      selectedOrg: 'o1',
      handlers: {
        '/api/v1/scan-setups': empty,
        '/api/v1/scanning-sessions': empty,
        '/api/v1/scan-events': empty,
        '/api/v1/scans': empty,
      },
    });
    expect(await screen.findByText('No look ups yet')).toBeInTheDocument();
  });
});
