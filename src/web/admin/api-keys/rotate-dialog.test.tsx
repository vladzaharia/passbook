import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import type { ApiKey } from './queries.ts';
import { RotateDialog } from './rotate-dialog.tsx';

afterEach(() => vi.unstubAllGlobals());

const NOW = Date.now();
const key = (orgId: string | null): ApiKey =>
  ({
    id: 'k1',
    orgId,
    name: 'Deploy job',
    prefix: 'abc123',
    scopes: ['passes:read'],
    mode: 'live',
    createdBy: 'u1',
    createdByName: 'Ada',
    createdAt: NOW - 86_400_000,
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
    kind: 'service',
    roles: [],
    retireAt: null,
  }) as unknown as ApiKey;

const shell = (client: QueryClient, children: ReactNode) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe('the rotate dialog', () => {
  it('drops the new secret when the key switches org, and from the mutation cache', async () => {
    stubFetch({
      '/api/v1/api-keys/k1/rotate': () =>
        json(
          {
            key: { ...key('o1'), id: 'k3', secret: 'pb_live_new999_SECRETVALUE' },
            previous: { ...key('o1'), retireAt: NOW + 3_600_000 },
          },
          201,
        ),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dialog = (orgId: string | null) => (
      <RotateDialog
        open
        onOpenChange={() => {}}
        principal="u1"
        keyData={key(orgId)}
        childCount={0}
      />
    );
    const view = render(shell(client, dialog('o1')));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Rotate' }));
    const reveal = await screen.findByRole('dialog', { name: /Copy the new key/ });
    expect(within(reveal).getByLabelText('API key')).toBeInTheDocument();
    view.rerender(shell(client, dialog('o2')));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Copy the new key/ })).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        client
          .getMutationCache()
          .getAll()
          .some((m) => JSON.stringify(m.state.data ?? null).includes('SECRETVALUE')),
      ).toBe(false),
    );
  });
});
