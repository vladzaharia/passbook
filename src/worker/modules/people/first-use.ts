import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ActRequest } from '../scan/act-claim.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileNoticeDigest } from './decision.ts';
import { prepareProfileOutputs } from './profile-outputs.ts';
import { profileEnabled, profileEnabledForScanner, recordProfileEvent } from './profile-rollout.ts';
import { captureReceipt, type Receipt, receiptOfferRead, receipts } from './repo-first-use.ts';

async function currentReceipt(ctx: ServiceContext, row: Receipt) {
  const terms = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  if (
    terms.channel !== 'email_delivery' ||
    terms.purpose !== 'visit_receipt' ||
    terms.use !== 'once' ||
    terms.outputs.length !== 1 ||
    terms.outputs[0] !== 'email' ||
    !terms.allowedRequired.includes(false) ||
    !terms.allowedAskAt.includes(row.askAt) ||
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

// A stale response cannot prompt the next visitor. The receipt itself remains recoverable privately.
export const offerWindowMs = 15_000;

export function freshArrival(actor: ScanActor, req: ActRequest, now: number) {
  const session = actor.scanningSession;
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    !actor.scanner ||
    session?.status !== 'active' ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.invalidScannerScope ||
    actor.gateAt !== undefined ||
    req.unverified ||
    req.input.method === 'manual' ||
    req.group ||
    req.origin ||
    req.approval ||
    req.overrideOf ||
    req.redeem ||
    req.override ||
    req.approveAs ||
    req.partyApproval ||
    req.amount !== undefined ||
    req.value !== undefined ||
    req.direction === 'out' ||
    (req.via && req.via !== 'kiosk_scan') ||
    Math.abs(now - req.clientTs) >= offerWindowMs
  )
    return null;
  return { scanner: actor.scanner, session };
}

export function receiptOfferPolicy(ctx: ServiceContext, termsJson: string) {
  try {
    const terms = ProfileSharingPolicySchema.safeParse(JSON.parse(termsJson));
    if (
      terms.success &&
      terms.data.purpose === 'visit_receipt' &&
      terms.data.channel === 'email_delivery' &&
      terms.data.audienceId === 'beneficiary' &&
      terms.data.use === 'once' &&
      terms.data.assurance === 'endpoint' &&
      terms.data.allowedAskAt.includes('first_scan')
    )
      return terms.data;
  } catch {
    recordProfileEvent(ctx, 'prompts', 'error');
  }
  return null;
}

export function planReceiptOffer(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  passId: string,
  scanId: string,
  now: number,
) {
  const arrival = freshArrival(actor, req, now);
  if (
    !arrival ||
    !profileEnabledForScanner(ctx, 'prompts', actor) ||
    !profileEnabledForScanner(ctx, 'delivery', actor)
  )
    return null;
  const { session, scanner } = arrival;
  return {
    read: receiptOfferRead(actor.orgId, passId, scanId, scanner.id, session.id, now),
    offered(result: D1Result | undefined) {
      const row = result?.results?.[0] as { termsJson?: unknown; locator?: unknown } | undefined;
      if (
        typeof row?.termsJson !== 'string' ||
        typeof row.locator !== 'string' ||
        !/^[0-9a-f]{32}$/.test(row.locator) ||
        ctx.clock.now() - now >= offerWindowMs ||
        !receiptOfferPolicy(ctx, row.termsJson)
      )
        return null;
      return { receiptOffer: true as const, receiptLocator: row.locator };
    },
  };
}
