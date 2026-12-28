import type { z } from 'zod';
import type { ScanBatchRequestSchema } from '../../../shared/contracts/scan-session.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import { offlineModeOf } from '../../../shared/scan-offline.ts';
import { safeEqualBytes } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { rosterSig } from './roster.ts';

type Request = z.infer<typeof ScanBatchRequestSchema>;
type Item = Request['items'][number];
export type Door = NonNullable<Item['door']>;

/**
 * How the server will treat the door's own word for a read. Nothing here lets a read in: `act`
 * decides every item again from the live pass. This only labels the record and refuses a read made
 * on a list that had already expired.
 *  - `refused`: the door turned the code away. It is recorded and never acted on.
 *  - `listed`: counts only under the offline list mode and a roster stamp this server signed.
 *  - anything else is `unverified`.
 */
export async function doorOf(
  ctx: ServiceContext,
  actor: ScanActor,
  item: Item,
  code: string | null,
  roster: Request['roster'],
): Promise<{ door: Door; expired: boolean }> {
  if (item.door === 'refused') return { door: 'refused', expired: false };
  // A rolling value cannot be checked on the door: it counts as static, whatever the list says (D14).
  if (
    item.door !== 'listed' ||
    offlineModeOf(actor.settings) !== 'list' ||
    !roster ||
    classifyRollingRead(code).kind === 'rolling'
  )
    return { door: 'unverified', expired: false };
  const want = await rosterSig(ctx, actor, roster.asOf, roster.validUntil);
  const enc = new TextEncoder();
  if (!safeEqualBytes(enc.encode(want), enc.encode(roster.sig)))
    return { door: 'unverified', expired: false };
  return { door: 'listed', expired: item.clientTs > roster.validUntil };
}
