import { type AssuranceLevel, AssuranceLevelSchema } from '../../../shared/contracts/assurance.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { minimumFor } from './badge-level.ts';
import type { ScanActor } from './guard.ts';
import { sessionMinimum } from './help-level.ts';
import { maskedName, summaryOf } from './override-start.ts';
import type { HelpRow } from './repo-help.ts';
import { candidateById } from './repo-lookup.ts';
import { getStaff } from './repo-staff.ts';
import { tagCardPhoto } from './tags-card.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';

/**
 * What a responder sees beyond the request. `withPhoto` is false for the requester's own device: the
 * holder's photo goes to responders only. The card holder and the summary use the override renderer.
 */
export async function helpDetail(
  ctx: ServiceContext,
  actor: ScanActor,
  row: HelpRow,
  withPhoto: boolean,
) {
  const db = ctx.env.DB;
  const [device, staff, candidate] = await Promise.all([
    first<{ name: string }>(
      db,
      'SELECT name FROM scanners WHERE id = ? AND org_id = ? AND mode = ?',
      [row.requester_scanner_id, row.org_id, row.mode],
    ),
    row.requester_staff_id ? getStaff(db, row.org_id, row.requester_staff_id) : null,
    row.pass_id ? candidateById(db, row.org_id, row.pass_id, row.mode) : null,
  ]);
  const deviceName = device?.name ?? null;
  const summary = await summaryOf(
    ctx,
    { ...actor, name: deviceName ?? actor.name },
    {
      needs: row.needs,
      requestHash: row.request_hash,
      passId: row.pass_id,
      templateId: row.template_id,
      scanId: row.scan_id,
      reasonCode: row.reason_code,
      actionId: row.action_id,
      actionKind: row.action_kind,
      amount: row.amount,
      max: row.max,
    },
  );
  return {
    card: {
      holder: summary.holder,
      passLabel: candidate
        ? (resolveCandidateReadTemplates(candidate)?.active.manifest.name ?? null)
        : null,
      photoUrl: withPhoto && candidate ? await tagCardPhoto(ctx, actor, candidate) : null,
    },
    requesterName: staff ? maskedName(staff.name) : null,
    deviceName,
    needsLevel: await needsLevelOf(ctx, actor, row),
    summary,
  };
}

/**
 * The level the request needs. P2's raise stores it in `needs_level`; a row without the column (or with
 * it empty) gets the value P2 computes at raise: the org's networked-approval minimum.
 */
async function needsLevelOf(
  ctx: ServiceContext,
  actor: ScanActor,
  row: HelpRow,
): Promise<AssuranceLevel> {
  const stored = AssuranceLevelSchema.safeParse((row as { needs_level?: unknown }).needs_level);
  if (stored.success) return stored.data;
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  return minimumFor('networkedApprove', policy, sessionMinimum(actor));
}
