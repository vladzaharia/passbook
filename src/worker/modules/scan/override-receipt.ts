import { ScanApprovalDoorbellSchema } from '../../../shared/contracts/scan-help-events.ts';
import { overrideReceiptEmail } from '../../email/staff-badge.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { scanHub } from './live.ts';
import { boundDeviceIds } from './repo-approvals.ts';
import { receiptOf } from './repo-override.ts';
import { orgNameOf } from './repo-pin-only.ts';

/**
 * Tells the Manager their badge approved an override (design section 6, step 6), after the grant commits.
 * Nothing here fails the grant: errors are logged with a code, never raised, and no address, code or PIN is
 * logged. It runs in `waitUntil`, never on the door path. Test mode sends no mail (the Test inbox only captures pass mail from the outbox, as for badge notices).
 */
export async function mailOverrideReceipt(ctx: ServiceContext, overrideId: string): Promise<void> {
  let orgId = '';
  try {
    const r = await receiptOf(ctx.env.DB, overrideId);
    orgId = r?.orgId ?? '';
    if (r) await ringApprover(ctx, overrideId, r);
    if (!r?.holderEmail) {
      ctx.log.info('scan.override_receipt', { orgId, code: 'OVERRIDE_RECEIPT_NO_EMAIL' });
      return;
    }
    if (r.mode === 'test' || (await isPreviewOnlyOrg(ctx.env.DB, r.orgId))) {
      ctx.log.info('scan.override_receipt', { orgId: r.orgId, code: 'OVERRIDE_RECEIPT_SKIPPED' });
      return;
    }
    const org = await orgNameOf(ctx.env.DB, r.orgId);
    if (!org) {
      ctx.log.info('scan.override_receipt', { orgId: r.orgId, code: 'OVERRIDE_RECEIPT_NO_ORG' });
      return;
    }
    await createEmailBindingMailer(ctx.env).send({
      to: r.holderEmail,
      ...overrideReceiptEmail(
        baseUrl(ctx.env),
        { line: r.receipt, requester: r.requester, overrideId },
        org.name,
      ),
    });
    ctx.log.info('scan.override_receipt', { orgId: r.orgId, code: 'OVERRIDE_RECEIPT' });
  } catch {
    // Provider errors can carry the address or the message, so none is logged.
    ctx.log.error('scan.override_receipt', { orgId, code: 'OVERRIDE_RECEIPT_FAILED' });
  }
}

/** A doorbell on the approver's own signed-in devices, never the requester's: the list route is the truth. */
async function ringApprover(
  ctx: ServiceContext,
  overrideId: string,
  r: NonNullable<Awaited<ReturnType<typeof receiptOf>>>,
): Promise<void> {
  try {
    const now = ctx.clock.now();
    const ids = await boundDeviceIds(ctx.env.DB, {
      orgId: r.orgId,
      mode: r.mode,
      staffId: r.staffId,
      exceptScannerId: r.scannerId,
      now,
    });
    const hub = scanHub(ctx, r.orgId, r.mode);
    for (const scannerId of ids)
      await hub.toDevice(
        { orgId: r.orgId, mode: r.mode, scannerId, now },
        ScanApprovalDoorbellSchema.parse({ approval: { id: overrideId } }),
        false,
      );
  } catch {
    ctx.log.error('scan.override_receipt', {
      orgId: r.orgId,
      code: 'OVERRIDE_RECEIPT_RING_FAILED',
    });
  }
}
