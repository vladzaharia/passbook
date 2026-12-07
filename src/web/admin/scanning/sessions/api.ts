import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type DeviceTypeBulkSwitch,
  DeviceTypeBulkSwitchResultSchema,
  DeviceTypeSwitchResultSchema,
} from '@/shared/contracts/scan-device-type-switch.ts';
import { ScreenNetworkSchema } from '@/shared/contracts/scan-screen-network.ts';
import { ScannerSchema } from '@/shared/contracts/scanners.ts';
import {
  CreatedScanningDeviceSchema,
  type CreateScanningDeviceSchema,
  type CreateScanningSessionSchema,
  ScanningDeviceSchema,
  ScanningSessionDetailSchema,
  ScanningSessionListSchema,
  type SessionHoldRequestSchema,
  type UpdateScanningDeviceSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import type { UpdateScanningSessionSchema } from '@/shared/contracts/scanning-sessions-lifecycle.ts';
import { api } from '@/web/lib/api.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { scanningKeys } from '../queries.ts';

export const sessionKeys = {
  all: ['admin', 'scanning', 'sessions'] as const,
  list: (orgId?: string) => ['admin', 'scanning', 'sessions', 'list', orgId] as const,
  detail: (id: string) => ['admin', 'scanning', 'sessions', 'detail', id] as const,
};
export function useScanningSessions(orgId?: string) {
  const scope = useOrgScope();
  const allowed = Boolean(
    !scope.isLoading &&
      !scope.isError &&
      orgId &&
      orgId === scope.orgId &&
      scope.membership?.capabilities.includes('scanning:read'),
  );
  return useInfiniteQuery({
    queryKey: [...sessionKeys.list(allowed ? scope.orgId : undefined), allowed],
    enabled: allowed,
    initialPageParam: undefined as string | undefined,
    refetchInterval: 5_000,
    queryFn: ({ pageParam, signal }) => {
      if (!allowed || !scope.orgId) throw new Error('Choose an authorized organization.');
      return api.get('/api/v1/scanning-sessions', ScanningSessionListSchema, {
        query: { orgId: scope.orgId, cursor: pageParam, limit: 50 },
        signal,
      });
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
export function useRefreshSessions() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: sessionKeys.all }),
      client.invalidateQueries({ queryKey: scanningKeys.scanners }),
    ]);
}
export function useCreateSession() {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: z.input<typeof CreateScanningSessionSchema>) =>
      api.post('/api/v1/scanning-sessions', ScanningSessionDetailSchema, body),
    onSuccess: refresh,
  });
}
export function useUpdateSession(id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: z.input<typeof UpdateScanningSessionSchema>) =>
      api.patch(`/api/v1/scanning-sessions/${id}`, ScanningSessionDetailSchema, body),
    onSuccess: refresh,
  });
}
/** Close now, Open now or Back to hours. */
export function useHoldSession(id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: z.input<typeof SessionHoldRequestSchema>) =>
      api.post(`/api/v1/scanning-sessions/${id}/hold`, ScanningSessionDetailSchema, body),
    onSuccess: refresh,
  });
}
export function useAddSessionDevice(id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: z.input<typeof CreateScanningDeviceSchema>) =>
      api.post(`/api/v1/scanning-sessions/${id}/devices`, CreatedScanningDeviceSchema, body),
    onSuccess: refresh,
  });
}
/** The owner, sign-in ceiling, alerts and coverage Add device cannot send: an edit once the device exists. */
export function useSaveStaffFields(sessionId: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: z.input<typeof UpdateScanningDeviceSchema> }) =>
      api.patch(`/api/v1/scanning-sessions/${sessionId}/devices/${id}`, ScanningDeviceSchema, body),
    onSuccess: () => {
      void refresh();
    },
  });
}
export function useUpdateSessionDevice(sessionId: string, id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: z.input<typeof UpdateScanningDeviceSchema>) =>
      api.patch(`/api/v1/scanning-sessions/${sessionId}/devices/${id}`, ScanningDeviceSchema, body),
    // Not returned: the sheet closes when the save lands, not after the lists refetch (slow under load).
    onSuccess: () => {
      void refresh();
    },
  });
}
/** Scanner <-> Operator: the type route; the PATCH never changes a device's type. */
export function useSwitchDeviceType(sessionId: string, id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: { type: 'scanner' | 'operator'; revision: number }) =>
      api.post(
        `/api/v1/scanning-sessions/${sessionId}/devices/${id}/type`,
        DeviceTypeSwitchResultSchema,
        body,
      ),
    onSuccess: () => {
      void refresh();
    },
  });
}
/** One or many devices to a type; `dryRun` checks and warns, and changes nothing. */
export function useBulkSwitchType(sessionId: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: ({ body, key }: { body: DeviceTypeBulkSwitch; key?: string }) =>
      api.post(
        `/api/v1/scanning-sessions/${sessionId}/devices/type`,
        DeviceTypeBulkSwitchResultSchema,
        body,
        key ? { headers: { 'Idempotency-Key': key } } : {},
      ),
    onSuccess: (done) => {
      if (!done.dryRun) void refresh();
    },
  });
}
export function useSetScreenNetwork(sessionId: string, id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (body: { cidrs: string[]; previous?: string[] | null }) =>
      api.put(
        `/api/v1/scanning-sessions/${sessionId}/devices/${id}/network`,
        ScreenNetworkSchema,
        body,
      ),
    onSettled: refresh,
  });
}
export function useRevokeSessionDevice(id: string) {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: () => api.post(`/api/v1/scanners/${id}/revoke`, ScannerSchema),
    onSuccess: refresh,
  });
}
/** Revokes a device chosen at call time: the pair sheet's one unpaired row. */
export function useRevokeDeviceById() {
  const refresh = useRefreshSessions();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/scanners/${id}/revoke`, ScannerSchema),
    onSuccess: refresh,
  });
}
