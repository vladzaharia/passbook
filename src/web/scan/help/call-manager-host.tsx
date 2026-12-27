import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { VisitController } from '../profile/visit-controller.ts';
import { CallManager } from '../ui/call-manager.tsx';
import {
  type CallManagerHandle,
  callManagerAvailable,
  useCallManager,
} from './use-call-manager.ts';
import type { UseHelp } from './use-help.ts';

/** One call per device. The private dialog and the scanner bar share the same pending request. */
export function useHandheldManager(
  help: UseHelp,
  session: ScanSession,
  online: boolean,
  visit?: VisitController,
) {
  const available = callManagerAvailable(session, online);
  const handle = useCallManager(help, visit?.referral, available);
  return available && !handle.off ? handle : undefined;
}

export function CallManagerHost({ handle }: { handle: CallManagerHandle | undefined }) {
  return handle ? <CallManager {...handle} /> : null;
}
