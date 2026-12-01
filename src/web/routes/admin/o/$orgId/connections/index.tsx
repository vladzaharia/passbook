import { createFileRoute } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { ConnectionsListPage } from '../../../../../admin/connections/list-page.tsx';
import { compactSearch } from '../../../../../lib/url-state.ts';

const searchSchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  health: z.string().optional().catch(undefined),
  tab: z.enum(['webhooks', 'tools']).optional().catch(undefined),
});

function ConnectionsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const onSearch = useCallback(
    (patch: Partial<typeof search>) =>
      void navigate({ search: (prev) => compactSearch({ ...prev, ...patch }), replace: true }),
    [navigate],
  );
  return <ConnectionsListPage search={search} onSearch={onSearch} />;
}

export const Route = createFileRoute('/admin/o/$orgId/connections/')({
  validateSearch: searchSchema,
  component: ConnectionsRoute,
});
