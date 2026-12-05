import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, sessionFixture, stubFetch } from '@/web/lib/test-utils.tsx';
import { waiver } from '../agreements/test-fixtures.ts';
import { useKioskAgreements } from './kiosk-api.ts';

const ORG = '01890000-0000-7000-8000-000000000001';

function Probe({ orgId }: { orgId: string }) {
  const forms = useKioskAgreements(orgId, 'waiver');
  if (forms.isError) return <p>failed</p>;
  return (
    <ul>
      {forms.data?.map((a) => (
        <li key={a.id}>{a.title}</li>
      ))}
    </ul>
  );
}

async function mount(orgId: string, capabilities: string[]) {
  const urls: URL[] = [];
  stubFetch({
    '/api/v1/session': () => json(sessionFixture('admin')),
    '/api/v1/orgs/memberships/me': () =>
      json({
        items: [membershipFixture(ORG, { capabilities: capabilities as never })],
        nextCursor: null,
      }),
    '/api/v1/scan-agreements': (url) => {
      urls.push(url);
      return json({
        items: [waiver(), waiver({ id: 'a2', title: 'Old waiver', archivedAt: 5 })],
        nextCursor: null,
      });
    },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: '/admin/o/$orgId/scanning',
    component: () => <Probe orgId={orgId} />,
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [`/admin/o/${ORG}/scanning`] }),
  });
  await router.load();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe('useKioskAgreements', () => {
  it('asks for the org, the kind and a page, and leaves archived forms out', async () => {
    const urls = await mount(ORG, ['scanning:read']);
    expect(await screen.findByText('Guest waiver')).toBeInTheDocument();
    expect(screen.queryByText('Old waiver')).toBeNull();
    expect(urls).toHaveLength(1);
    expect(urls[0]?.searchParams.get('orgId')).toBe(ORG);
    expect(urls[0]?.searchParams.get('kind')).toBe('waiver');
  });

  it('does not ask without scanning:read', async () => {
    const urls = await mount(ORG, ['org:manage']);
    await new Promise((r) => setTimeout(r, 50));
    expect(urls).toHaveLength(0);
  });
});
