import { type ReactElement, useEffect, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';

/**
 * Hands the session type to the switch, which reads the stored type on boot, on a 409
 * `DEVICE_TYPE_CHANGED` and when the session names another type. It loads with the lazy API chunk.
 */
export function useTypeWatch(
  api: ScanApi,
  session: ScanSession | null,
  failed: boolean,
  refetch: () => Promise<void>,
  kiosk: { id: string } | null = null,
): ReactElement | null {
  const [slate, setSlate] = useState<ReactElement | null>(null);
  useEffect(() => {
    void api.typeSwitch({ revoked: refetch, onUnknown: setSlate }, session, failed, kiosk);
  }, [api, session, failed, refetch, kiosk]);
  return slate;
}
