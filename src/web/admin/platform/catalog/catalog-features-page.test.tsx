import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { problem, renderApp, stubFetch } from '@/web/lib/test-utils.tsx';
import { isCatalogConflict, usePatchDraft } from './queries.ts';
import { BASE, handlers } from './test-kit.ts';

describe('catalog features page', () => {
  it('renders the status, the base version and a grid with a plan column per plan', async () => {
    await renderApp('/admin/platform/catalog/2', { session: 'admin', handlers });
    expect(await screen.findByRole('grid', { name: 'Features by plan' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Season Pass/ })).toBeInTheDocument();
    expect(screen.getByText('Based on version 1')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('shows not found for a version id that is not a number', async () => {
    await renderApp('/admin/platform/catalog/abc', { session: 'admin', handlers });
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('opens the draft from the index', async () => {
    await renderApp('/admin/platform/catalog', { session: 'admin', handlers });
    expect(await screen.findByRole('button', { name: 'Open draft' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New draft' })).toBeNull();
  });
});

describe('usePatchDraft', () => {
  const wrapper = (client: QueryClient) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  it('sends If-Match and surfaces a stale etag as a conflict without refetching', async () => {
    const seen: Array<string | null> = [];
    stubFetch({
      [`${BASE}/2`]: (_u, init) => {
        seen.push(new Headers(init?.headers).get('if-match'));
        return problem(409, 'CATALOG_VERSION_CONFLICT', 'The draft changed. Reload it and retry.');
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['platform', 'catalog', 'version', 2], { stale: true });
    const { result } = renderHook(() => usePatchDraft(2), { wrapper: wrapper(client) });
    await act(async () => {
      result.current.mutate({
        etag: '"old"',
        patch: { planValues: { starter: { templates: 14 } } },
      });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(seen).toEqual(['"old"']);
    expect(isCatalogConflict(result.current.error)).toBe(true);
    expect(client.getQueryState(['platform', 'catalog', 'version', 2])?.isInvalidated).toBe(false);
  });
});
