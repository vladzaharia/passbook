import { acceptedCodesFor, refusedKinds } from '../../../shared/accepted-codes.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { parseAcceptedCodes } from './accepted-codes-json.ts';
import type { ScanActor } from './actor.ts';
import { admittingEntry } from './admits.ts';
import type { RosterRow } from './repo-roster.ts';

/**
 * The kinds one pass refuses on this device, from the same layers the online door merges (org fallback,
 * the pass's active template, the pass, the scanner, the admitting event). The single place the roster
 * gathers layers: switch to the shared layer helper of the online door at merge.
 */
export async function rosterRefuseOf(
  ctx: ServiceContext,
  actor: ScanActor,
  now: number,
): Promise<(row: RosterRow) => AcceptedCodeKind[] | undefined> {
  const org = (await getOrgSettings(ctx, actor.orgId))['scan.acceptedCodes'];
  return (row) => {
    const pass = { templateId: row.template_id, personalization: JSON.parse(row.personalization) };
    const entry = actor.events ? admittingEntry(actor, pass, now) : null;
    const event = actor.events
      ? entry && entry !== 'templates'
        ? entry.event
        : null
      : actor.event;
    return refusedKinds(
      acceptedCodesFor({
        org,
        template: parseAcceptedCodes(row.template_codes),
        pass: parseAcceptedCodes(row.pass_codes),
        event: event?.acceptedCodes,
        scanner: actor.settings.checkIn?.acceptedCodes,
      }).kinds,
    );
  };
}
