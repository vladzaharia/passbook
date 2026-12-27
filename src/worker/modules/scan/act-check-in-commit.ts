import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { Grant } from '../../platform/authority.ts';
import type { AfterRead } from '../../platform/authority-after.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { planReceiptOffer } from '../people/first-use.ts';
import type { ActRequest } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { planOptionalOffer } from './profile-optional-view.ts';
import type { Found } from './resolve.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

/** The extra proof fence and the winning scan remain in the same D1 transaction. */
export async function commitCheckInGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  passId: string,
  now: number,
  grant: Grant,
  after: readonly AfterRead[],
) {
  const checks = req.profileAdmission?.commitFence;
  if (!checks?.length) return grant.commitWith(after);
  const fence = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.check_in',
    now,
    target: passId,
    checks,
  });
  const result = await grantedBatchWith(ctx.env.DB, [fence, grant], after);
  return { writes: result.grants[1] ?? [], after: result.after };
}
/** Offer markers are private to the winning device, from the reads appended to its one commit. */
export function planCheckInOffers(
  {
    ctx,
    actor,
    req,
    found,
  }: { ctx: ServiceContext; actor: ScanActor; req: ActRequest; found: Found },
  scanId: string,
  now: number,
  arriving: boolean,
) {
  const eligible = arriving && found.liveCandidate?.profileFirstUse;
  const receipt = eligible ? planReceiptOffer(ctx, actor, req, found.pass.id, scanId, now) : null;
  const optional = eligible ? planOptionalOffer(ctx, actor, req, scanId, now) : null;
  const reads = [...(receipt ? [receipt.read] : []), ...(optional ? [optional.read] : [])];
  return {
    reads,
    apply(outcome: ScanOutcome, after: readonly D1Result[]): ScanOutcome {
      if (!reads.length || outcome.checkIn?.direction === 'out') return outcome;
      const results = after.slice(-reads.length);
      return {
        ...outcome,
        ...(receipt?.offered(results[0]) ? { receiptOffer: true as const } : {}),
        ...(optional?.offered(results.at(-1)) ? { optionalView: true as const } : {}),
      };
    },
  };
}
