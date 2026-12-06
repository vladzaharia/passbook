import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { CallManager } from '../ui/call-manager.tsx';
import { callManagerAvailable, useCallManager } from './use-call-manager.ts';
import type { UseHelp } from './use-help.ts';

/** Call manager for the handheld bar: nothing at all when no manager can be called. */
export function CallManagerHost({
  help,
  session,
  online,
}: {
  help: UseHelp;
  session: ScanSession;
  online: boolean;
}) {
  const available = callManagerAvailable(session, online);
  const handle = useCallManager(help);
  return available && !handle.off ? <CallManager {...handle} /> : null;
}
