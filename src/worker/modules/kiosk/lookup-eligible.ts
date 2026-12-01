import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { resolveOutcome } from '../scan/resolve-outcome.ts';

/**
 * Whether this device's session would let the pass in today: the scan's own read, so scope, templates,
 * validity and the day all apply as at a door. Reads only; no scan row. `out` also needs the pass to be in.
 */
export async function admissible(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  out: boolean,
): Promise<boolean> {
  const { outcome } = await resolveOutcome(ctx, actor, {
    idempotencyKey: ctx.ids.id(),
    input: { passId, method: 'nfc' },
    clientTs: ctx.clock.now(),
  });
  const card = outcome.card;
  if (outcome.kind !== 'ready' || !card || card.status !== 'active') return false;
  return !out || card.door?.state === 'in';
}
