import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/web/lib/api.ts';
import { requestKeys } from './keys.ts';

/** The sidebar reads only the pending total, so the entry bundle carries none of the page's schema. */
const CountSchema = z.object({ pending: z.number().int() });

/** The accent pill on the sidebar's Access requests item; its own chunk. Nothing at zero. */
export function AccessRequestCount() {
  const query = useQuery({
    queryKey: requestKeys.count,
    queryFn: ({ signal }) =>
      api.get('/api/v1/platform/access-requests', CountSchema, {
        query: { state: 'pending', limit: 1 },
        signal,
      }),
    retry: false,
    staleTime: 60_000,
  });
  const pending = query.data?.pending ?? 0;
  if (pending === 0) return null;
  return (
    <span
      role="status"
      aria-label={`${pending} pending`}
      className="ml-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-medium text-accent-on tabular-nums"
    >
      {pending}
    </span>
  );
}
