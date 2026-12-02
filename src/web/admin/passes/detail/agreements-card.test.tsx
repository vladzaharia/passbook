import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { json, problem } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { AgreementsCard } from './agreements-card.tsx';

const pass = { id: 'p1', orgId: 'o1', status: 'active' } as unknown as PassDetailDto;
const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  agreementId: 'g1',
  versionId: 'v1',
  version: 2,
  kind: 'waiver',
  title: 'Liability waiver',
  // 2026-03-01 07:30 UTC: still the evening of Feb 28 in Los Angeles, already Mar 1 in Auckland.
  acceptedAt: Date.UTC(2026, 2, 1, 7, 30),
  signerRole: 'self',
  typedName: 'Maya Okafor',
  minorName: null,
  hasSignature: true,
  current: true,
  ...over,
});
const zone = (value: string) => ({
  '/api/v1/settings': () =>
    json({
      items: [
        {
          scope: 'org:o1',
          key: 'org.timeZone',
          value,
          source: 'org',
          updatedAt: null,
          updatedBy: null,
        },
      ],
    }),
});
const list = (items: unknown[]) => ({
  '/api/v1/passes/p1/agreements': () => json({ items }),
});

afterEach(() => vi.restoreAllMocks());

describe('Agreements card', () => {
  it('lists each acceptance with title, version, time and signer', async () => {
    renderTags(<AgreementsCard pass={pass} />, {
      ...list([
        row(),
        row({ id: 'a2', title: 'House rules', signerRole: 'guardian', minorName: 'Noa' }),
      ]),
      ...zone('America/Los_Angeles'),
    });
    const rows = within(await screen.findByRole('list', { name: 'Agreements' })).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Liability waiver v2');
    expect(rows[0]).toHaveTextContent('Maya Okafor');
    expect(rows[0]).not.toHaveTextContent('for ');
    expect(rows[1]).toHaveTextContent('Maya Okafor for Noa');
  });

  it("shows the time in the org's time zone", async () => {
    renderTags(<AgreementsCard pass={pass} />, {
      ...list([row()]),
      ...zone('Pacific/Auckland'),
    });
    await waitFor(() => expect(screen.getByRole('listitem')).toHaveTextContent('Mar 1, 2026'));
  });

  it('renders nothing without acceptances', async () => {
    const { container } = renderTags(<AgreementsCard pass={pass} />, list([]));
    await waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull());
    expect(screen.queryByText('Agreements')).not.toBeInTheDocument();
  });

  it('renders nothing where the plan has no walk-ins', async () => {
    renderTags(<AgreementsCard pass={pass} />, {
      '/api/v1/passes/p1/agreements': () => problem(403, 'FEATURE_NOT_INCLUDED', 'Not included.'),
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Agreements')).not.toBeInTheDocument();
  });
});
