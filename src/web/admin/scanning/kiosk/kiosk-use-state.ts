import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { useNow } from '../../../ui/rel-time.tsx';
import { useKioskIntent } from './kiosk-api.ts';
import { isPaused, kioskChipKey, readingsStale } from './kiosk-state.ts';

/** The one state a kiosk shows, and whether its readings are last reported rather than live. */
export function useKioskState(
  sessionId: string,
  device: Pick<ScanningDevice, 'id' | 'revoked' | 'paired' | 'online'>,
  status: KioskStatus | undefined,
  stopped: boolean,
) {
  const intent = useKioskIntent(sessionId, device.id);
  const now = useNow();
  const paused = isPaused(status?.screen, status?.at, intent);
  const key = kioskChipKey(device, paused, status?.screen, stopped);
  return { key, paused, now, stale: readingsStale(key, status?.at, now) };
}
