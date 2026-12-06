import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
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
    await waitFor(() =>
      expect(document.getElementById('role-billing-blurb')).toHaveTextContent(
        'Included from Backstage',
      ),
    );
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeDisabled();
  });

  it('keeps roles disabled until the catalogue arrives', async () => {
    stubFetch({
      '/api/v1/orgs/o1/roles': () => new Promise<Response>(() => {}),
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OrgRolePicker orgId="o1" roles={[]} onChange={() => {}} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeDisabled();
  });

  it('shows an error line when the catalogue fails and keeps roles open', async () => {
    stubFetch({ '/api/v1/orgs/o1/roles': () => json({ error: 'x' }, 500) });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OrgRolePicker orgId="o1" roles={[]} onChange={() => {}} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Could not load plan limits/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeEnabled();
  });
});
