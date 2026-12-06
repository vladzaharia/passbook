import type { PlatformAdminResult } from '../../../shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as COPY } from '../../../shared/copy/platform-admin.ts';
import type { Actor } from '../../platform/actor.ts';
import { ConflictError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { configuredNames } from '../auth/service.ts';
import { auditActorOf } from './actor.ts';
import { idpClient } from './client.ts';
import { idpCodeOf } from './errors.ts';
import { needBinding } from './ops-start.ts';
import { peopleOfSubjects } from './repo-platform-admin.ts';
import { limitRevokes, removePlatformAdmin, writeCtx } from './service-platform-admin.ts';

const ROLE = 'platform_admin';

/**
 * Takes a Polaris ID account that has no PassBook user out of the admin group (design 5's override, by subject).
 * An account that has a PassBook user is removed through that user, so every guard there applies.
 */
export async function removeUnlinkedAdmin(
  ctx: ServiceContext,
  actor: Actor,
  subject: string,
): Promise<PlatformAdminResult> {
  needBinding(ctx);
  if (configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS').includes(subject))
    throw new ConflictError(COPY.pinned, 'IDP_ADMIN_PINNED');
  const person = (await peopleOfSubjects(ctx.env.DB, [subject])).get(subject);
  if (person) return removePlatformAdmin(ctx, actor, person.userId, { external: true });
  const rpc = idpClient(ctx.env, ctx.log);
  if (!(await rpc.health()).features.protectedMembers)
    throw new UnavailableError(COPY.unavailable, 'IDP_UNAVAILABLE');
  await limitRevokes(ctx, actor);
  try {
    const result = await rpc.setProtectedMember(
      subject,
      ROLE,
      false,
      writeCtx(ctx, actor, 'remove_external'),
    );
    if (result.dryRun) return { userId: subject, platformAdmin: false, group: 'queued' };
    if (result.result === 'removed')
      await recordAudit(ctx, {
        ...auditActorOf(actor),
        action: 'idp.remove_external',
        targetType: 'subject',
        targetId: subject,
        detail: { role: ROLE },
      });
  } catch (error) {
    ctx.log.warn('idp.platform_admin_group_queued', {
      code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE',
    });
    throw new UnavailableError(COPY.unavailable, 'IDP_UNAVAILABLE');
  }
  return { userId: subject, platformAdmin: false, group: 'none' };
}
