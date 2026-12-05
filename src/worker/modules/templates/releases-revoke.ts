import type {
  RevokeTemplateRelease,
  TemplateReleaseRevocation,
} from '../../../shared/contracts/template-releases.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeTemplateWrite, keysApplyOnly } from './access.ts';
import { missingRelease, scopedTemplate, writable } from './releases-domain.ts';
import { writeRevocation } from './repo-release-revoke.ts';
import { getRelease } from './repo-releases.ts';

/** Withdraws an approved release of any provider: a rollback can no longer restore it. */
export async function revokeRelease(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  templateId: string,
  body: RevokeTemplateRelease,
): Promise<TemplateReleaseRevocation> {
  keysApplyOnly(auth, body.provider);
  const template = await scopedTemplate(ctx, auth, templateId, body, true);
  writable(template, body, true);
  const authority = await authorizeTemplateWrite(ctx, auth, body.orgId, 'templates:review');
  const target = await getRelease(ctx.env.DB, body.releaseId);
  if (
    !target ||
    target.templateId !== templateId ||
    target.orgId !== body.orgId ||
    target.mode !== body.mode ||
    target.provider !== body.provider ||
    target.source !== 'approved'
  )
    throw missingRelease();
  const now = ctx.clock.now();
  await writeRevocation(ctx, authority, target, body.reason, now);
  return { releaseId: target.id, revokedAt: now };
}
