import type { GuestCodeRotated } from '../../../shared/contracts/guest-codes.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { getPassForWrite } from '../passes/pass-access.ts';
import { publishPass } from '../passes/publish.ts';
import type { ScopeArg } from '../passes/scope.ts';
import type { Actor } from '../passes/service.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { guestCodeSlot, reserveGuestCode } from './guest-code.ts';
import { deleteGuestCode, deleteOtherGuestCodes } from './repo-guest-codes.ts';

const causeOf = (actor: Actor) => (actor.type === 'api_key' ? 'api' : 'admin');

/**
 * A new code replaces the pass's old one: the new digest is reserved first, the pass is republished with
 * the new code in its field, then the old rows go. If the republish fails the new row goes and the old
 * code still works. The audit row never carries a code.
 */
export async function rotateGuestCode(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority?: TenantPassWrite,
): Promise<GuestCodeRotated> {
  const pass = await getPassForWrite(ctx.env.DB, passId, scope);
  if (pass.removedAt !== null || pass.status !== 'active')
    throw new ConflictError('Only an active pass can get a new guest code.', 'PASS_NOT_ACTIVE');
  const template = await resolveTemplate(ctx, pass.orgId, pass.templateId, pass.templateVersion);
  const slot = await guestCodeSlot(ctx, {
    orgId: pass.orgId,
    manifest: template.manifest,
    input: pass.personalization,
    createdAt: pass.createdAt,
  });
  if (!slot) throw new ConflictError('This pass has no guest code.', 'GUEST_CODE_NOT_ENABLED');
  const reserved = await reserveGuestCode(ctx, {
    orgId: pass.orgId,
    mode: pass.mode,
    passId: pass.id,
    expiresAt: slot.expiresAt,
  });
  try {
    await publishPass(ctx, {
      passId,
      orgScope: scope,
      cause: causeOf(actor),
      actor,
      ...(authority ? { authority } : {}),
      mutate: (current) => ({
        personalization: { ...current.personalization, [slot.field]: reserved.code },
        fieldSources: { ...current.fieldSources },
      }),
    });
  } catch (error) {
    await deleteGuestCode(ctx.env.DB, pass.orgId, pass.mode, reserved.digest);
    throw error;
  }
  await deleteOtherGuestCodes(ctx.env.DB, pass, reserved.digest);
  await recordAudit(ctx, {
    orgId: pass.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'pass.guest_code_rotate',
    targetType: 'pass',
    targetId: pass.id,
  });
  return { code: reserved.code, expiresAt: slot.expiresAt };
}
