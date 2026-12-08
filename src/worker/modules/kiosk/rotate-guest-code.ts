import type { Mode } from '../../../shared/contracts/common.ts';
import type { GuestCodeRotated } from '../../../shared/contracts/guest-codes.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { sealGuestCode } from '../passes/guest-code-seal.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { getPassForWrite } from '../passes/pass-access.ts';
import { publishPass } from '../passes/publish.ts';
import { readGuestCodeSeal } from '../passes/repo-guest-code-seal.ts';
import type { ScopeArg } from '../passes/scope.ts';
import type { Actor } from '../passes/service.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { guestCodeSlot, reserveGuestCode } from './guest-code.ts';
import { countGuestCodeRotate } from './guest-code-limits.ts';
import { deleteOtherGuestCodes, insertGuestCodeIfMissing } from './repo-guest-codes.ts';

const causeOf = (actor: Actor) => (actor.type === 'api_key' ? 'api' : 'admin');

/**
 * Whatever code the pass's seal holds when the publish is over is the one valid code: the reservation of a
 * rotate that lost the race, or one whose publish failed before it committed, goes with the other old rows.
 * The seal is re-read until two reads agree, so two rotates at once end with one live code.
 */
export async function settleGuestCode(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  slot: { expiresAt: number },
): Promise<string | null> {
  let last: string | null = null;
  for (let n = 0; n < 4; n++) {
    const digest = (await readGuestCodeSeal(ctx.env.DB, pass.orgId, pass.id))?.digest ?? null;
    if (digest === null) return null;
    if (digest === last) return digest;
    await insertGuestCodeIfMissing(ctx.env.DB, {
      orgId: pass.orgId,
      mode: pass.mode,
      passId: pass.id,
      digest,
      expiresAt: slot.expiresAt,
      now: ctx.clock.now(),
    });
    await deleteOtherGuestCodes(ctx.env.DB, pass, digest);
    last = digest;
  }
  return last;
}

/**
 * A new code replaces the pass's old one: the new digest is reserved first, the pass is republished with
 * the new code and its seal, then the rows settle on the code the seal holds. The audit row never carries a
 * code.
 */
export async function rotateGuestCode(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority: TenantPassWrite,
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
  await countGuestCodeRotate(ctx, pass.orgId, actor);
  const reserved = await reserveGuestCode(ctx, {
    orgId: pass.orgId,
    mode: pass.mode,
    passId: pass.id,
    expiresAt: slot.expiresAt,
  });
  let failure: unknown;
  try {
    await publishPass(ctx, {
      passId,
      orgScope: scope,
      cause: causeOf(actor),
      actor,
      authority,
      force: true,
      guestRotation: {
        code: reserved.code,
        seal: await sealGuestCode(ctx.env, reserved.code, {
          passId: pass.id,
          orgId: pass.orgId,
          digest: reserved.digest,
        }),
      },
    });
  } catch (error) {
    failure = error;
  }
  const held = await settleGuestCode(ctx, pass, slot);
  // A publish that threw after its commit leaves the new code on the pass: that is a rotate that worked.
  if (failure !== undefined) {
    if (held !== reserved.digest) throw failure;
    ctx.log.warn('guest_code.rotate_publish_error', {
      code: 'GUEST_CODE_ROTATE_PUBLISH_ERROR',
      orgId: pass.orgId,
      passId: pass.id,
    });
  }
  await recordAudit(ctx, {
    orgId: pass.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'pass.guest_code_rotate',
    targetType: 'pass',
    targetId: pass.id,
    detail: { expiresAt: slot.expiresAt },
  });
  if (held !== reserved.digest)
    throw new ConflictError(
      'Another new guest code was made at the same time. Try again.',
      'PASS_CONFLICT',
    );
  return { code: reserved.code, expiresAt: slot.expiresAt };
}
