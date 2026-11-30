import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import { useHub } from '../operator/floor/use-hub.ts';
import { helpRaiseOf } from './raise-body.ts';
import type { RequesterHelp } from './requester.ts';
import { type UseRequesterOptions, useRequesterHelp } from './use-requester.ts';

/** Ask a manager for the held verdict; undefined when offline or no one can approve. */
export function useHoldHelp(
  s: ScanState,
  session: ScanSession,
  api: UseRequesterOptions['api'],
  dispatch: (e: ScanEvent) => void,
): RequesterHelp | undefined {
  const l = s.loop;
  const hold = l.s === 'verdict' && l.outcome.reason === 'needs_approval' ? l : null;
  const hub = useHub(s.online && s.started);
  const help = useRequesterHelp({
    api,
    hub,
    enabled: s.online && s.started,
    holdKey: hold ? hold.input.id : null,
    raise: () => (hold ? helpRaiseOf(hold, s.scope.direction) : null),
    alerts: session.workspace?.device.alerts === 'off' ? 'off' : 'ring',
    onDone: () => dispatch({ type: 'dismiss' }),
  });
  return hold && s.online && hold.outcome.approvals ? help : undefined;
}
