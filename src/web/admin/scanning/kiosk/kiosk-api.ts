import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { z } from 'zod';
import { KioskStatusSchema } from '@/shared/contracts/scan-kiosk.ts';
import type { UpdateSessionDeviceSchema } from '@/shared/contracts/scan-kiosk-admin.ts';
import { ScanDevicePauseSchema } from '@/shared/contracts/scan-session.ts';
import { ScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import { api } from '@/web/lib/api.ts';
import { sessionKeys } from '../sessions/api.ts';
import type { PauseIntent } from './kiosk-state.ts';

/** The live mirror and counts refresh this often while the tab is visible. */
export const KIOSK_POLL_MS = 10_000;
/** After one, then two or more failed polls: the wait grows, and recovers on a success. */
export const KIOSK_BACKOFF_MS = [KIOSK_POLL_MS, 30_000, 60_000] as const;
/** Failed polls in a row before the page says it is not updating. */
export const NOT_UPDATING_AFTER = 2;

export const kioskKeys = {
  status: (sessionId: string, deviceId: string) =>
    ['admin', 'scanning', 'kiosk', sessionId, deviceId, 'status'] as const,
  intent: (sessionId: string, deviceId: string) =>
    ['admin', 'scanning', 'kiosk', sessionId, deviceId, 'intent'] as const,
};

const base = (sessionId: string, deviceId: string) =>
  `/api/v1/scanning-sessions/${sessionId}/devices/${deviceId}`;

/**
 * The kiosk's status. `poll` keeps it live (the device page): every 10 s while the tab is
 * visible, backing off to 30 s then 60 s while polls fail, and `notUpdating` after two in a row.
 * Without `poll` (the device list) it is read once and again when the window regains focus.
 */
export function useKioskStatus(sessionId: string, deviceId: string, enabled = true, poll = true) {
  const failures = useRef(0);
  const [failed, setFailed] = useState(0);
  const query = useQuery({
    queryKey: kioskKeys.status(sessionId, deviceId),
    enabled,
    retry: false,
    staleTime: poll ? 0 : 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: poll
      ? () =>
          KIOSK_BACKOFF_MS[Math.min(failures.current, KIOSK_BACKOFF_MS.length - 1)] ?? KIOSK_POLL_MS
      : false,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      try {
        const status = await api.get(
          `${base(sessionId, deviceId)}/kiosk-status`,
          KioskStatusSchema,
          { signal },
        );
        failures.current = 0;
        setFailed(0);
        return status;
      } catch (error) {
        failures.current += 1;
        setFailed(failures.current);
        throw error;
      }
    },
  });
  return { ...query, notUpdating: failed >= NOT_UPDATING_AFTER };
}

/** What the admin last asked of the kiosk, until the kiosk's own report overtakes it. */
export function useKioskIntent(sessionId: string, deviceId: string): PauseIntent | undefined {
  return (
    useQuery<PauseIntent | null>({
      queryKey: kioskKeys.intent(sessionId, deviceId),
      enabled: false,
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: Number.POSITIVE_INFINITY,
      queryFn: () => null,
    }).data ?? undefined
  );
}

export type KioskAction = 'pause' | 'resume' | 'reload';

/**
 * Pause, Resume or Reload. Pause and Resume keep the server's answer as the kiosk's state at once,
 * then the status and the session refetch.
 */
export function useKioskControl(sessionId: string, deviceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: KioskAction) =>
      api.post(`${base(sessionId, deviceId)}/${action}`, ScanDevicePauseSchema, {}),
    onSuccess: (result, action) => {
      if (action !== 'reload') {
        client.setQueryData<PauseIntent>(kioskKeys.intent(sessionId, deviceId), {
          paused: result.paused,
          at: result.at,
        });
      }
      return Promise.all([
        client.invalidateQueries({ queryKey: kioskKeys.status(sessionId, deviceId) }),
        client.invalidateQueries({ queryKey: sessionKeys.all }),
      ]);
    },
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
