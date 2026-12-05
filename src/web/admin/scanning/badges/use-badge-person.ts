import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ScanStaffSchema } from '@/shared/contracts/scanners.ts';
import { api } from '@/web/lib/api.ts';
import type { ScanStaff } from '../staff-dialogs.tsx';

export const StaffListSchema = z.object({
  items: z.array(ScanStaffSchema),
  pinOnlyOff: z.literal(true).optional(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().nullish(),
});

/** The list route's page cap; the lookup reads whole pages until it finds the person. */
const LOOKUP_PAGE = 200;
const LOOKUP_PAGES = 25;

/**
 * The person a `?staffId` link names. The admin API has no single-person read and no id filter,
 * so a person outside the loaded rows is found by paging the unfiltered list.
 */
export function useBadgePerson({
  orgId,
  mode,
  staffId,
  loaded,
  ready,
}: {
  orgId: string;
  mode: string;
  staffId: string | undefined;
  loaded: ScanStaff[];
  /** The visible list has settled; looking further before then would race it. */
  ready: boolean;
}) {
  const found = staffId ? loaded.find((p) => p.id === staffId) : undefined;
  const lookup = useQuery({
    queryKey: ['admin', 'scanning', 'staff-person', orgId, mode, staffId],
    enabled: Boolean(staffId) && !found && ready,
    retry: false,
    queryFn: async ({ signal }): Promise<ScanStaff | null> => {
      let cursor: string | undefined;
      for (let page = 0; page < LOOKUP_PAGES; page++) {
        const list = await api.get('/api/v1/scan-staff', StaffListSchema, {
          query: { orgId, limit: LOOKUP_PAGE, ...(cursor ? { cursor } : {}) },
          signal,
        });
        const hit = list.items.find((p) => p.id === staffId && p.orgId === orgId);
        if (hit) return hit;
        if (!list.nextCursor) return null;
        cursor = list.nextCursor;
      }
      return null;
    },
  });
  const searching = Boolean(staffId) && !found;
  return {
    person: found ?? (searching ? (lookup.data ?? undefined) : undefined),
    missing: searching && lookup.data === null,
    error: searching ? lookup.error : null,
    retry: () => lookup.refetch(),
  };
}
