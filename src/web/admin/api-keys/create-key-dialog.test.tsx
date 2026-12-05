import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { CreateKeyDialog } from './create-key-dialog.tsx';
import { createKey, next, toReview } from './wizard-test-utils.ts';

afterEach(() => vi.unstubAllGlobals());

const shell = (client: QueryClient, children: ReactNode) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe('the New API key dialog', () => {
  it('drops the secret when the org switches, and from the mutation cache', async () => {
    stubFetch({
      '/api/v1/api-keys': () =>
        json(
          {
            id: 'k1',
            orgId: null,
            name: 'CI key',
            prefix: 'abc123',
            scopes: ['passes:read'],
            mode: 'live',
            createdBy: 'u1',
            createdByName: 'Ada',
            createdAt: 1_700_000_000_000,
            lastUsedAt: null,
            expiresAt: null,
            revokedAt: null,
            secret: 'wlt_abc123_SECRETVALUE',
          },
          201,
        ),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dialog = (orgId: string | null) => (
      <CreateKeyDialog
        open
        onOpenChange={() => {}}
        principal="u1"
        orgId={orgId}
        orgName="North"
        capabilities={null}
        developerOrg={false}
      />
    );
    const view = render(shell(client, dialog('o1')));
    const user = userEvent.setup();
    const wizard = await screen.findByRole('dialog', { name: 'New API key' });
    await user.type(within(wizard).getByLabelText(/Name/), 'CI key');
    await next(user, wizard);
    await within(wizard).findByRole('heading', { name: 'What it can do' });
    await toReview(user, wizard);
    await createKey(user, wizard);
    await screen.findByRole('dialog', { name: /Copy your key/ });
    view.rerender(shell(client, dialog('o2')));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Copy your key/ })).not.toBeInTheDocument(),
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
