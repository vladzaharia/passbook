import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/web/lib/query-client.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { OrgRolePicker } from './org-role-picker.tsx';

const row = (role: string, label: string, over = {}) => ({
  role,
  label,
  summary: `${label} line`,
  rank: 0,
  capabilities: [],
  requiresAdvanced: false,
  available: true,
  includedFrom: null,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('OrgRolePicker', () => {
  it('reads the org catalogue and locks what the plan lacks', async () => {
    stubFetch({
      '/api/v1/orgs/o1/roles': () =>
        json({
          orgId: 'o1',
          levels: [row('read_only', 'Viewer')],
          addOns: [
            row('billing', 'Billing', {
              available: false,
              includedFrom: { id: 'p', name: 'Backstage' },
            }),
          ],
        }),
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OrgRolePicker orgId="o1" roles={[]} onChange={() => {}} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Included from Backstage')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeDisabled();
  });
});
