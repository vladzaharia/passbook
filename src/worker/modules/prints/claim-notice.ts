import { PRINT_CLAIM_COPY } from '../../../shared/copy/print-claims.ts';
import { notice } from '../../email/org-closed.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { depsOf } from '../passes/deps.ts';
import type { Pass } from '../passes/repo-map.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';

/**
 * Tells the holder their printed ticket was added to a phone, so a claim by someone else is noticed. It never
 * fails the claim: a send problem is logged under its code and nothing else (no address, code or token).
 */
export async function notifyClaimed(ctx: ServiceContext, pass: Pass): Promise<void> {
  if (!pass.holderEmail) return;
  try {
    if (await isPreviewOnlyOrg(ctx.env.DB, pass.orgId)) return;
    const org = await getOrg(ctx.env.DB, pass.orgId);
    const mail = notice(
      baseUrl(ctx.env),
      PRINT_CLAIM_COPY.addedSubject,
      PRINT_CLAIM_COPY.addedBody,
      org?.name,
    );
    await depsOf(ctx.env).mailer.send({ to: pass.holderEmail, orgId: pass.orgId, ...mail });
  } catch {
    // Provider errors can carry message content: the code and the pass are enough.
    ctx.log.error('prints.claim_notice_failed', {
      code: 'PRINT_CLAIM_NOTICE',
      orgId: pass.orgId,
      passId: pass.id,
    });
  }
}
