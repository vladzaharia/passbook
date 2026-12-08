import type { z } from 'zod';
import type { OrgSsoExemptionListSchema } from '../../../shared/contracts/org-sso-lifecycle.ts';
import { MAX_ORG_SSO_EXEMPTIONS } from '../../../shared/contracts/org-sso-lifecycle.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo-exemptions.ts';

type List = z.infer<typeof OrgSsoExemptionListSchema>;

export async function listOrgSsoExemptions(ctx: ServiceContext, orgId: string): Promise<List> {
  const rows = await repo.listExemptions(ctx.env.DB, orgId);
  return {
    exemptions: rows.map((r) => ({
      userId: r.user_id,
      name: r.name,
      email: r.email,
      createdAt: r.created_at,
      createdBy: r.created_by,
    })),
    limit: MAX_ORG_SSO_EXEMPTIONS,
  };
}

const entry = (actor: Actor, orgId: string, userId: string, action: string) => ({
  ...auditActor(actor),
  orgId,
  action,
  targetType: 'user',
  targetId: userId,
  detail: {},
});

/** Up to two org admins may still sign in through Polaris ID when org sign-on is down. The database refuses a third, or anyone who is not an active org admin. */
export async function addOrgSsoExemption(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  userId: string,
): Promise<List> {
  try {
    await repo.insertExemption(
      ctx,
      orgId,
      userId,
      actor.id ?? 'system',
      entry(actor, orgId, userId, 'org_sso.exemption_added'),
    );
  } catch (e) {
    const info = classifyD1Error(e, { triggers: true });
    if (info?.kind === 'unique') return listOrgSsoExemptions(ctx, orgId);
    if (info?.kind === 'trigger' && info.detail === 'exemption limit')
      throw new ConflictError(
        `At most ${MAX_ORG_SSO_EXEMPTIONS} admins can be exempt. Remove one first.`,
        'ORG_SSO_EXEMPTION_LIMIT',
      );
    if (info?.kind === 'trigger')
      throw new ConflictError('Only an active org admin can be exempt.', 'ORG_SSO_EXEMPTION_ADMIN');
    throw e;
  }
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'exemption_added'));
  return listOrgSsoExemptions(ctx, orgId);
}

export async function removeOrgSsoExemption(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  userId: string,
): Promise<List> {
  const removed = await repo.deleteExemption(
    ctx,
    orgId,
    userId,
    entry(actor, orgId, userId, 'org_sso.exemption_removed'),
  );
  if (!removed) throw new NotFoundError('That admin is not exempt.', 'ORG_SSO_EXEMPTION_NOT_FOUND');
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'exemption_removed'));
  return listOrgSsoExemptions(ctx, orgId);
}
