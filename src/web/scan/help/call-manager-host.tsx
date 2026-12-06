import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { CallManager } from '../ui/call-manager.tsx';
import { callManagerAvailable, useCallManager } from './use-call-manager.ts';

/** Call manager for the handheld bar: nothing at all when no manager can be called. */
export function CallManagerHost({
  api,
  session,
  online,
}: {
  api: ScanApi;
  session: ScanSession;
  online: boolean;
}) {
  const available = callManagerAvailable(session, online);
  const handle = useCallManager(api, available);
  return available && !handle.off ? <CallManager {...handle} /> : null;
}
