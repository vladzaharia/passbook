import type { ServiceContext } from '../../platform/service-context.ts';
import { type ActRequest, requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { consumePresentation, readPresentation, reservationOf } from './presentation-proof.ts';
import { declined } from './profile-approval.ts';
import { profileActorDigest } from './profile-scanner.ts';
import { managerSource, matchingRetap } from './repo-profile-retap.ts';

/** Resolve an immutable desk action only after verifying the original input.
 * The admission key never changes when a manager takes over. */
export async function bindDeskAdmission(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  scope: { caseId: string; passId: string; actionId: string },
) {
  const source = await managerSource(ctx.env.DB, actor, scope.caseId, scope.passId);
  if (!source) {
    if (req.presentation || req.actionId !== scope.actionId) throw declined();
    return;
  }
  const now = ctx.clock.now();
  if (
    !source.rawAction ||
    !source.expiresAt ||
    source.expiresAt <= now ||
    source.actorDigest !== (await profileActorDigest(actor)) ||
    (req.actionId !== scope.actionId && req.actionId !== source.rawAction) ||
    (await requestHashOf({ ...req, actionId: source.rawAction, continuation: undefined })) !==
      source.inputDigest
  )
    throw declined();
  req.actionId = scope.actionId;
  if (source.sourceKind === 'code') {
    if (
      req.presentation ||
      !('code' in req.input) ||
      !['camera', 'wedge'].includes(req.input.method)
    )
      throw declined();
    return;
  }
  if (
    source.sourceKind !== 'local' ||
    !source.key ||
    !req.presentation ||
    !req.profileAdmission ||
    !req.onWin
  )
    throw declined();
  const [original, latest] = await Promise.all([
    readPresentation(ctx, actor, req.presentation),
    reservationOf(ctx, actor, source.key),
  ]);
  if (
    latest?.state !== 'reserved' ||
    latest.expiresAt <= now ||
    original.id !== source.sourceId ||
    original.passId !== scope.passId ||
    original.operationKey !== req.idempotencyKey ||
    latest.actionId !== scope.actionId ||
    latest.bindingId !== original.bindingId
  )
    throw declined();
  req.profileAdmission.checks.push(matchingRetap(source.overrideId, now, latest.id));
  const commit = req.onWin;
  req.onWinTables = [...(req.onWinTables ?? []), 'scan_presentations'];
  req.onWin = (g, id, won) => {
    const at = ctx.clock.now();
    consumePresentation(g, original, at, won);
    consumePresentation(g, latest, at, won);
    commit(g, id, won);
  };
}
