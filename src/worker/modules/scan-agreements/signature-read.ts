import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { getSignature } from '../kiosk/signature-store.ts';
import type { Pass } from '../passes/repo-map.ts';
import type { Actor } from '../passes/service.ts';
import { liveSignatureEnvelope } from './repo-acceptances.ts';

const gone = () => new NotFoundError('Signature not found.', 'SIGNATURE_NOT_FOUND');

/**
 * The signature PNG of one acceptance of this pass. The read is audited before any byte is decrypted, so a read
 * never goes unrecorded. Nothing here logs a name or bytes.
 */
export async function readSignature(
  ctx: ServiceContext,
  actor: Actor,
  pass: Pass,
  acceptanceId: string,
): Promise<Uint8Array> {
  const envelope = await liveSignatureEnvelope(
    ctx.env.DB,
    pass.orgId,
    pass.mode,
    pass.id,
    acceptanceId,
  );
  if (!envelope) throw gone();
  await recordAudit(ctx, {
    orgId: pass.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'scan_agreement.signature.read',
    targetType: 'scan_agreement_acceptance',
    targetId: acceptanceId,
    detail: { passId: pass.id },
  });
  let png: Uint8Array | null;
  try {
    png = await getSignature(ctx, { orgId: pass.orgId, acceptanceId, ...envelope });
  } catch (error) {
    ctx.log.error('agreements.signature_unreadable', {
      orgId: pass.orgId,
      code: 'AGREEMENT_SIGNATURE_UNREADABLE',
      error,
    });
    throw error;
  }
  if (!png) throw gone();
  return png;
}
