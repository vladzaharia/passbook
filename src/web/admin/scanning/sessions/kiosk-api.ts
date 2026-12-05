import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { AgreementListSchema } from '@/shared/contracts/scan-agreements.ts';
import {
  type CreateSessionDeviceSchema,
  KioskPresetListSchema,
} from '@/shared/contracts/scan-kiosk-admin.ts';
import { CreatedScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { sessionKeys } from './api.ts';

export function useKioskPresets() {
  return useQuery({
    queryKey: ['admin', 'scanning', 'kiosk-presets'],
    queryFn: ({ signal }) => api.get('/api/v1/kiosk-presets', KioskPresetListSchema, { signal }),
    staleTime: 300_000,
  });
}

/** Current agreements or waivers of this mode, archived ones left out. */
export function useKioskAgreements(orgId: string, kind: 'agreement' | 'waiver') {
  const mode = useMode();
  const scope = useOrgScope();
  const allowed = Boolean(
    !scope.isLoading &&
      !scope.isError &&
      orgId === scope.orgId &&
      scope.membership?.capabilities.includes('scanning:read'),
  );
  return useQuery({
    queryKey: ['admin', 'scanning', 'kiosk-agreements', mode, orgId, kind, allowed],
    enabled: allowed,
    queryFn: ({ signal }) =>
      api.get('/api/v1/scan-agreements', AgreementListSchema, {
        query: { orgId, kind, limit: 100 },
        signal,
      }),
    select: (page) => page.items.filter((a) => a.archivedAt === null),
  });
}

export function useAddKiosk(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof CreateSessionDeviceSchema>) =>
      api.post(`/api/v1/scanning-sessions/${sessionId}/devices`, CreatedScanningDeviceSchema, body),
    onSuccess: () => client.invalidateQueries({ queryKey: sessionKeys.all }),
  });
}
