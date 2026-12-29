import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { StaffProfileView, ViewProfile } from '../../../shared/contracts/scan-profile-view.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { freshArrival, offerWindowMs } from '../people/first-use.ts';
import { profileEnabledForScanner, recordProfileEvent } from '../people/profile-rollout.ts';
import { staffOutputs } from '../people/release.ts';
import type { ActRequest } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { activeDecision } from './profile-approval.ts';
import { audienceAllows, profileActorDigest, profileViewer } from './profile-scanner.ts';
import { grantOptional, optionalOfferRead, optionalReview } from './repo-profile-optional.ts';

export function planOptionalOffer(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  scanId: string,
  now: number,
) {
  if (
    !freshArrival(actor, req, now) ||
    req.via ||
    !profileViewer(actor) ||
    !profileEnabledForScanner(ctx, 'views', actor)
  )
    return null;
  return {
    read: optionalOfferRead(actor, scanId, now),
    offered(result: D1Result | undefined) {
      return result?.results?.length === 1 && ctx.clock.now() - now < offerWindowMs;
    },
  };
}

const desk = { step: 'desk' } as const;
type OptionalInput = Extract<ViewProfile, { operation: 'optional' | 'optional_refresh' }>;

export async function viewOptional(
  ctx: ServiceContext,
  actor: ScanActor,
  scanId: string,
  input: OptionalInput,
): Promise<StaffProfileView> {
  const [row, digest] = await Promise.all([
    optionalReview(ctx.env.DB, actor, scanId, ctx.clock.now()),
    profileActorDigest(actor),
  ]);
  if (!row?.decisionId || row.approvedAt === null) return desk;
  try {
    const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
    if (!audienceAllows(actor, policy.audienceId)) return desk;
    const decision = await activeDecision(ctx, actor, row, false);
    const now = ctx.clock.now();
    const deadline = Math.min(
      row.scanAt + offerWindowMs,
      row.delegationUntil ?? Infinity,
      row.approvedAt + 1000 * policy.durationSeconds,
    );
    if (deadline <= now) return desk;
    if (row.viewId) {
      if (
        row.actorDigest !== digest ||
        !row.expiresAt ||
        row.expiresAt <= now ||
        row.expiresAt > deadline ||
        row.viewedRevision !== row.profileRevision
      )
        return desk;
      if (input.operation === 'optional') return { step: 'viewed' };
      if (input.receiptId !== row.viewId) return desk;
      await grantOptional(ctx, actor, row, decision, scanId, digest, row.viewId, row.expiresAt);
      return ctx.clock.now() < row.expiresAt && profileEnabledForScanner(ctx, 'views', actor)
        ? { step: 'unchanged' }
        : desk;
    }
    if (input.operation !== 'optional') return desk;
    const outputs = staffOutputs(policy, row.profileRevision, now);
    if (!outputs) return desk;
    const receiptId = ctx.ids.id();
    await grantOptional(ctx, actor, row, decision, scanId, digest, receiptId, deadline);
    if (ctx.clock.now() >= deadline || !profileEnabledForScanner(ctx, 'views', actor)) return desk;
    recordProfileEvent(ctx, 'views', 'propagated', ctx.clock.now() - row.approvedAt);
    return { step: 'display', receiptId, expiresAt: deadline, use: policy.use, outputs };
  } catch (error) {
    if (error instanceof AppError && error.status === 409) {
      recordProfileEvent(ctx, 'views', 'conflict');
      return desk;
    }
    recordProfileEvent(ctx, 'views', 'error');
    throw error;
  }
}
