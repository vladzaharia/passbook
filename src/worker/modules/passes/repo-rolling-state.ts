import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';

/**
 * `pass_rolling_state` is Apple-only: channel `A` rows. Google (`G`) has none (the phone computes its code and
 * the server sends no refreshes) and Samsung (`S`) has none while dark.
 *
 * The Apple refresh schedule of a pass that just started rolling: due now (`next_push_at` 0), no step
 * pushed yet. Rides in the enable batch, after the seed row it hangs off.
 */
export function insertRollingState(
  g: Grant,
  passId: string,
  expectedVersion: number,
): GrantedStatement {
  return g.insertSelect(
    'pass_rolling_state',
    ['pass_id', 'channel', 'next_push_at', 'last_step'],
    [passId, 'A', 0, -1],
    { when: [exists('passes', { id: passId, version: expectedVersion })] },
  );
}
