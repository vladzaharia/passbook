import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ScanStaffSchema } from '@/shared/contracts/scanners.ts';
import { api } from '@/web/lib/api.ts';
import { ApiError } from '@/web/lib/errors.ts';
import type { ScanStaff } from '../staff-dialogs.tsx';

export const StaffListSchema = z.object({
  items: z.array(ScanStaffSchema),
  pinOnlyOff: z.literal(true).optional(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().nullish(),
});

/** The person a `?staffId` link names, read by id when they are outside the loaded rows. */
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
  /** The visible list has settled; reading before then would race it. */
  ready: boolean;
}) {
  const found = staffId ? loaded.find((p) => p.id === staffId) : undefined;
  const lookup = useQuery({
    queryKey: ['admin', 'scanning', 'staff-person', orgId, mode, staffId],
    enabled: Boolean(staffId) && !found && ready,
    retry: false,
    queryFn: async ({ signal }): Promise<ScanStaff | null> => {
      try {
        return await api.get(`/api/v1/scan-staff/${staffId}`, ScanStaffSchema, {
          query: { orgId },
          signal,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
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
