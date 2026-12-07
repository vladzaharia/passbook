import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import type { Hub } from '../operator/floor/use-hub.ts';
import { helpRaiseOf } from './raise-body.ts';
import type { RequesterHelp } from './requester.ts';
import type { UseHelp } from './use-help.ts';
import { type UseRequesterOptions, useRequesterHelp } from './use-requester.ts';

/**
 * Ask a manager for the held verdict: `asking` is undefined when offline or no one can approve.
 * `help` is the device's one help store, which the Call manager reads too.
 */
export function useHoldHelp(
  s: ScanState,
  session: ScanSession,
  api: UseRequesterOptions['api'],
  dispatch: (e: ScanEvent) => void,
  hub: Hub,
): { asking: RequesterHelp | undefined; help: UseHelp } {
  const l = s.loop;
  const hold = l.s === 'verdict' && l.outcome.reason === 'needs_approval' ? l : null;
  const { help, ...requester } = useRequesterHelp({
    api,
    hub,
    enabled: s.online && s.started,
    holdKey: hold ? hold.input.id : null,
    raise: () => (hold ? helpRaiseOf(hold, s.scope.direction) : null),
    alerts: session.workspace?.device.alerts === 'off' ? 'off' : 'ring',
    onDone: () => dispatch({ type: 'dismiss' }),
  });
  const asking = hold && s.online && hold.outcome.approvals ? requester : undefined;
  return { asking, help };
}
