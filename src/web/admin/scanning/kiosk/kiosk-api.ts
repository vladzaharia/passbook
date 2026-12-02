import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { KioskStatusSchema } from '@/shared/contracts/scan-kiosk.ts';
import type { UpdateSessionDeviceSchema } from '@/shared/contracts/scan-kiosk-admin.ts';
import { ScanDevicePauseSchema } from '@/shared/contracts/scan-session.ts';
import { ScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import { api } from '@/web/lib/api.ts';
import { sessionKeys } from '../sessions/api.ts';

/** The live mirror and counts refresh this often while the tab is visible. */
export const KIOSK_POLL_MS = 10_000;

export const kioskKeys = {
  status: (sessionId: string, deviceId: string) =>
    ['admin', 'scanning', 'kiosk', sessionId, deviceId, 'status'] as const,
};

const base = (sessionId: string, deviceId: string) =>
  `/api/v1/scanning-sessions/${sessionId}/devices/${deviceId}`;

/** Polls `kiosk-status`; react-query pauses it while the tab is hidden. */
export function useKioskStatus(sessionId: string, deviceId: string, enabled = true) {
  return useQuery({
    queryKey: kioskKeys.status(sessionId, deviceId),
    enabled,
    refetchInterval: KIOSK_POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: ({ signal }) =>
      api.get(`${base(sessionId, deviceId)}/kiosk-status`, KioskStatusSchema, { signal }),
  });
}

export type KioskAction = 'pause' | 'resume' | 'reload';

/** Pause, Resume or Reload; the status and the session refetch when it lands. */
export function useKioskControl(sessionId: string, deviceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: KioskAction) =>
      api.post(`${base(sessionId, deviceId)}/${action}`, ScanDevicePauseSchema, {}),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: kioskKeys.status(sessionId, deviceId) }),
        client.invalidateQueries({ queryKey: sessionKeys.all }),
      ]),
  });
}

/** A partial `kiosk` patch with the revision the form was opened on. */
export function useUpdateKiosk(sessionId: string, deviceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof UpdateSessionDeviceSchema>) =>
      api.patch(base(sessionId, deviceId), ScanningDeviceSchema, body),
    onSuccess: () => client.invalidateQueries({ queryKey: sessionKeys.all }),
  });
}
