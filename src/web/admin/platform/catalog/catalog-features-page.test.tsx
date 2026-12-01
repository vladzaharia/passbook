import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { json, problem, renderApp, stubFetch } from '@/web/lib/test-utils.tsx';
import { BASE_VALUES, PLANS } from './fixtures.ts';
import { isCatalogConflict, usePatchDraft } from './queries.ts';

const detail = (version: number, status: 'draft' | 'published', templates: number) => ({
  version,
  status,
  createdAt: 1,
  publishedAt: status === 'published' ? 1 : null,
  plans: PLANS,
  planValues: { ...BASE_VALUES, starter: { ...BASE_VALUES.starter, templates } },
  addons: [],
  eventPass: {
    sizes: [],
    doorDays: 1,
    plans: [],
    doorFeaturesOf: 'standard',
    discountable: false,
    annual: false,
    iconKey: 'x',
  },
  groups: [],
  rows: [],
  switches: {},
  terms: {
    overageCap: { default: 'next_plan_price', alertsPct: [] },
    discountClass: { pct: 0, onPlan: true, onAddons: true, onExtras: false, withAnnual: false },
    hold: { months: 1, undoDays: 1 },
  },
});

const versionResponse = (version: number, status: 'draft' | 'published', templates: number) =>
  new Response(JSON.stringify(detail(version, status, templates)), {
    status: 200,
    headers: { 'content-type': 'application/json', etag: `"v${version}"` },
  });

const BASE = '/api/v1/platform/catalog/versions';
const handlers = {
  [BASE]: () =>
    json({
      items: [
        { version: 2, status: 'draft', createdAt: 2, publishedAt: null },
        { version: 1, status: 'published', createdAt: 1, publishedAt: 1 },
      ],
      nextCursor: null,
    }),
  [`${BASE}/2`]: () => versionResponse(2, 'draft', 12),
  [`${BASE}/1`]: () => versionResponse(1, 'published', 10),
};

describe('catalog features page', () => {
  it('renders the status, the base version and one row per feature with a value per plan', async () => {
    await renderApp('/admin/platform/catalog/2', { session: 'admin', handlers });
    const row = (await screen.findByRole('rowheader', { name: 'Templates' })).closest('tr');
    expect(row).not.toBeNull();
    expect(
      within(row as HTMLElement)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['3', '12', 'No limit']);
    expect(screen.getByText('Based on version 1')).toBeInTheDocument();
    expect(screen.getByText('draft')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Season Pass' })).toBeInTheDocument();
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

  it('sends If-Match and surfaces a stale etag as a conflict that reloads the draft', async () => {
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
    expect(client.getQueryState(['platform', 'catalog', 'version', 2])?.isInvalidated).toBe(true);
  });
});
