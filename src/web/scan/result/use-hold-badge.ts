import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { helpRaiseOf } from '../help/raise-body.ts';
import type { InputClaims } from '../input/claim.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import {
  type BadgeOverride,
  type BadgeOverrideDeps,
  useBadgeOverride,
} from './use-badge-override.ts';

/**
 * A manager's badge for the held verdict (D12), when the org has badges on and the scanner is
 * online. The server re-derives the act from the same request Ask a manager raises.
 */
export function useHoldBadge(
  s: ScanState,
  session: Pick<ScanSession, 'badges'>,
  api: BadgeOverrideDeps['api'],
  claims: InputClaims,
  dispatch: (e: ScanEvent) => void,
): BadgeOverride | undefined {
  const l = s.loop;
  const hold = l.s === 'verdict' && l.outcome.reason === 'needs_approval' ? l : null;
  const active = hold !== null && s.online && session.badges === true;
  const badge = useBadgeOverride({
    api,
    claims,
    holdKey: active ? hold.input.id : null,
    start: () => {
      const act = hold ? helpRaiseOf(hold, s.scope.direction)?.act : undefined;
      return act ? { kind: 'act', request: act } : null;
    },
    onDone: () => dispatch({ type: 'dismiss' }),
  });
  return active ? badge : undefined;
}
