import type { PlatformAdminResult } from '../../../shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as COPY } from '../../../shared/copy/platform-admin.ts';
import type { Actor } from '../../platform/actor.ts';
import { AppError, ConflictError, NotFoundError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { configuredNames } from '../auth/service.ts';
import { auditActorOf } from './actor.ts';
import { idpClient } from './client.ts';
import { idpCodeOf, mapIdpError } from './errors.ts';
import { needBinding } from './ops-start.ts';
import { peopleOfSubjects } from './repo-platform-admin.ts';
import { inGroup, limitRevokes, removePlatformAdmin, writeCtx } from './service-platform-admin.ts';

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
  const member = await inGroup(ctx, actor, subject);
  if (member === null) throw new UnavailableError(COPY.unavailable, 'IDP_UNAVAILABLE');
  if (!member) throw new NotFoundError('Member not found.', 'MEMBER_NOT_FOUND');
  await limitRevokes(ctx, actor);
  let removed = false;
  try {
    const result = await rpc.setProtectedMember(
      subject,
      ROLE,
      false,
      writeCtx(ctx, actor, 'remove_external'),
    );
    if (result.dryRun) return { userId: subject, platformAdmin: false, group: 'queued' };
    removed = result.result === 'removed';
  } catch (error) {
    ctx.log.warn('idp.remove_external_failed', { code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE' });
    throw mapIdpError(error, ctx.log);
  }
  if (removed) {
    try {
      await recordAudit(ctx, {
        ...auditActorOf(actor),
        action: 'idp.remove_external',
        targetType: 'subject',
        targetId: subject,
        detail: { role: ROLE },
      });
    } catch (error) {
      // The member is already out of the group: say so, never as a failed removal.
      ctx.log.error('idp.remove_external_unaudited', {
        code: 'IDP_AUDIT_FAILED',
        role: ROLE,
        action: 'idp.remove_external',
        error,
      });
      throw new AppError(
        'IDP_AUDIT_FAILED',
        500,
        'The account left the group, but PassBook could not record it. Tell the PassBook owner.',
        { cause: error },
      );
    }
  }
  return { userId: subject, platformAdmin: false, group: 'none' };
}
