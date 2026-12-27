import { refusedKinds } from '../../../shared/accepted-codes.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { mergeAcceptedLayers, orgCodesOf } from './accepted.ts';
import { parseAcceptedCodes } from './accepted-codes-json.ts';
import type { ScanActor } from './actor.ts';
import { admittingEntry } from './admits.ts';
import type { RosterRow } from './repo-roster.ts';

/**
 * The kinds one pass refuses on this device, from the same layers the online door merges (org fallback,
 * the pass's pinned template version, the pass, the scanner, the admitting event). The org default comes from
 * the online door's `orgCodesOf` and the template is the pinned version, as in `gatherLayers`; the roster has
 * rows, not candidates, so it merges the same layers with `mergeAcceptedLayers` (the one D4 rule).
 */
type Row = Pick<RosterRow, 'template_id' | 'personalization' | 'template_codes' | 'pass_codes'>;
export async function rosterRefuseOf(
  ctx: ServiceContext,
  actor: ScanActor,
  now: number,
): Promise<(row: Row) => AcceptedCodeKind[] | undefined> {
  const org = await orgCodesOf(ctx, actor.orgId);
  return (row) => {
    const pass = { templateId: row.template_id, personalization: JSON.parse(row.personalization) };
    const entry = actor.events ? admittingEntry(actor, pass, now) : null;
    const event = actor.events
      ? entry && entry !== 'templates'
        ? entry.event
        : null
      : actor.event;
    return refusedKinds(
      mergeAcceptedLayers({
        org,
        template: parseAcceptedCodes(row.template_codes),
        pass: parseAcceptedCodes(row.pass_codes),
        event: event?.acceptedCodes,
        scanner: actor.settings.checkIn?.acceptedCodes,
      }).kinds,
    );
  };
}
