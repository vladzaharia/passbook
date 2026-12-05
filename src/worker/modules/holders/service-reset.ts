import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { assertWritableMode, type ScopeArg } from '../passes/scope.ts';
import type { Actor } from '../passes/service.ts';
import { assertNoTransfer, load, type TransferResult } from './service-operations.ts';

/**
 * Undo a squatted personalization: the pass goes to the same holder and owner under a new
 * credential. The old serial is retired, the stored personalization goes, and the holder is
 * emailed a new link.
 */
export async function resetPersonalization(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority: TenantPassWrite,
): Promise<TransferResult> {
  const pass = await load(ctx, passId, scope);
  assertWritableMode(scope, pass.mode);
  assertNoTransfer(pass);
  if (!pass.holderEmail)
    throw new ConflictError('The pass has no holder to send a new link to.', 'PASS_CONFLICT');
  return startCredentialTransfer(
    ctx,
    actor,
    passId,
    { holderEmail: pass.holderEmail, ownerUserId: pass.ownerUserId },
    scope,
    {
      kind: 'tenant-holder',
      expected: pass,
      authority,
      audit: {
        orgId: pass.orgId,
        actorType: actor.type,
        actorId: actor.id,
        action: 'pass.personalization_reset',
        targetType: 'pass',
        targetId: passId,
      },
    },
  );
}
