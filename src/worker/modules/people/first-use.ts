import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from './decision.ts';
import { prepareProfileOutputs } from './profile-outputs.ts';
import { profileEnabled, recordProfileEvent } from './profile-rollout.ts';
import { captureReceipt, type Receipt, receipts } from './repo-first-use.ts';

async function currentReceipt(ctx: ServiceContext, row: Receipt) {
  const terms = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  if (
    terms.channel !== 'email_delivery' ||
    terms.purpose !== 'visit_receipt' ||
    terms.use !== 'once' ||
    terms.outputs.length !== 1 ||
    terms.outputs[0] !== 'email' ||
    !terms.allowedRequired.includes(false) ||
    !terms.allowedAskAt.includes('first_scan') ||
    row.approvedAt + 1000 * terms.durationSeconds <= ctx.clock.now()
  )
    return false;
  const [digest, outputs] = await Promise.all([
    profileNoticeDigest(row),
    prepareProfileOutputs(
      ctx,
      {
        orgId: row.orgId,
        mode: 'test',
        passId: row.passId,
        relationshipId: row.relationshipId,
        relationshipGeneration: row.relationshipGeneration,
        ownerGeneration: row.ownerGeneration,
      },
      ['email'],
    ),
  ]);
  return (
    digest === row.noticeDigest &&
    outputs.fields[0]?.version === row.fieldVersion &&
    outputs.fields[0]?.assurance === 'endpoint'
  );
}

export async function firstUse(ctx: ServiceContext, orgId: string, passId: string) {
  if (!profileEnabled(ctx, 'delivery', 'test', { orgId })) return;
  for (const row of await receipts(ctx, orgId, passId)) {
    try {
      if (
        (await currentReceipt(ctx, row)) &&
        profileEnabled(ctx, 'delivery', row.mode, { orgId, sessionId: row.sessionId ?? '' })
      ) {
        await captureReceipt(ctx, row);
        recordProfileEvent(ctx, 'delivery', 'propagated', ctx.clock.now() - row.approvedAt);
      }
    } catch (error) {
      // A revoked grant, superseded field or winning duplicate cannot release any value.
      if (!(error instanceof ConflictError || error instanceof NotFoundError)) {
        recordProfileEvent(ctx, 'delivery', 'error');
        throw error;
      }
      recordProfileEvent(ctx, 'delivery', 'conflict');
      ctx.log.info('profile.first_use_closed', { orgId, code: error.code });
    }
  }
}
