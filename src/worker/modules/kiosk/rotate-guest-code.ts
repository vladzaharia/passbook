import type { GuestCodeRotated } from '../../../shared/contracts/guest-codes.ts';
import { grant } from '../../platform/authority.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { getPassForWrite } from '../passes/pass-access.ts';
import { publishPass } from '../passes/publish.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import type { ScopeArg } from '../passes/scope.ts';
import type { Actor } from '../passes/service.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { liveGuestRow, swapGuestRow } from '../quad-codes/repo-guest.ts';
import { guestTextOfPlan, planGuestQuad, withQuadRetry } from '../quad-codes/service.ts';
import { guestCodeSlot } from './guest-code.ts';
import { countGuestCodeRotate } from './guest-code-limits.ts';

const causeOf = (actor: Actor) => (actor.type === 'api_key' ? 'api' : 'admin');

/**
 * A new code replaces the pass's old one: the live row is retired and the next generation's row takes its
 * place in one batch, then the pass is republished (its field holds only the sentinel; the code is derived at
 * emit). The audit row never carries a code.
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
  let oldId: string | null = null;
  const plan = await withQuadRetry(
    async () => {
      oldId = (await liveGuestRow(ctx.env.DB, pass.orgId, pass.id))?.id ?? null;
      return planGuestQuad(ctx, pass, slot.expiresAt);
    },
    async (planned) => {
      const g = grant(ctx, {
        purpose: 'org_mode.pass.guest_code_rotate',
        principal: tenantPrincipal(authority),
        target: pass.id,
        checks: capabilityChecks(authority),
        tables: ['pass_quad_codes'],
      });
      swapGuestRow(g, oldId, planned, ctx.clock.now());
      await g.commit();
      // The swap lands only while the old row is live and unexpired: a row revoked meanwhile is not revived.
      if ((await liveGuestRow(ctx.env.DB, pass.orgId, pass.id))?.id !== planned.id)
        throw new ConflictError('The guest code changed meanwhile. Try again.', 'PASS_CONFLICT');
      return planned;
    },
  );
  try {
    await publishPass(ctx, {
      passId,
      orgScope: scope,
      cause: causeOf(actor),
      allowGuestCode: true,
      actor,
      authority,
      mutate: (current) => ({
        personalization: { ...current.personalization, [slot.field]: GUEST_CODE_SENTINEL },
        fieldSources: { ...current.fieldSources },
      }),
    });
  } catch {
    // The swap committed, so the new code is the live one and is returned whatever failed here; the wallet copy catches up on the next publish.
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
  return { code: await guestTextOfPlan(ctx, plan), expiresAt: slot.expiresAt };
}
