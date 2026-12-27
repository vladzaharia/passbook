import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { CallManager } from '../ui/call-manager.tsx';
import { callManagerAvailable, useCallManager } from './use-call-manager.ts';
import type { UseHelp } from './use-help.ts';

/** Call manager for the handheld bar: nothing at all when no manager can be called. */
export function CallManagerHost({
  help,
  session,
  online,
  takeReferral,
}: {
  help: UseHelp;
  session: ScanSession;
  online: boolean;
  takeReferral?: (() => { dispatchRef: string; expiresAt: number } | null) | undefined;
}) {
  const available = callManagerAvailable(session, online);
  const handle = useCallManager(help, takeReferral);
  return available && !handle.off ? <CallManager {...handle} /> : null;
}
