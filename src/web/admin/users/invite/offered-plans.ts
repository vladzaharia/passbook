import { useQuery } from '@tanstack/react-query';
import { PublicCatalogSchema } from '@/shared/contracts/catalog.ts';
import { CreateOrgSchema } from '@/shared/contracts/orgs.ts';
import { api } from '@/web/lib/api.ts';

const STARTABLE: readonly string[] = CreateOrgSchema.shape.preset.unwrap().options;

/** The plan ids a new organization may start on: those the org contract takes that the catalog sells and bills. */
export function useOfferedPlanIds() {
  return useQuery({
    queryKey: ['catalog', 'public'],
    queryFn: ({ signal }) => api.get('/api/v1/catalog', PublicCatalogSchema, { signal }),
    staleTime: 60_000,
    select: (catalog) =>
      catalog.plans
        .filter((p) => p.sellable && p.billable && STARTABLE.includes(p.id))
        .map((p) => p.id),
  });
}
