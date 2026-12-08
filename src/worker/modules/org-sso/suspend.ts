import type { z } from 'zod';
import type { OrgSsoConfigSchema } from '../../../shared/contracts/org-sso.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { revokeOrgSsoAccess } from '../auth/sessions.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';
import { transition } from './repo-enforce.ts';
import { getOrgSso } from './service.ts';

/** A platform admin turns the org's sign-on off for cause: state suspended, sessions ended, org admins told. */
export async function suspendOrgSso(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  reason: string,
): Promise<z.infer<typeof OrgSsoConfigSchema>> {
  const config = await repo.getConfig(ctx.env.DB, orgId);
  if (!config || config.state === 'suspended' || config.state === 'draft')
    throw new ConflictError('Org sign-on is not in use.', 'ORG_SSO_STATE');
  const moved = await transition(
    ctx,
    {
      configId: config.id,
      orgId,
      version: config.version,
      from: [config.state],
      to: 'suspended',
      tested: false,
      endSessions: true,
    },
    {
      ...auditActor(actor),
      orgId,
      action: 'org_sso.platform_suspended',
      targetType: 'org_sso_config',
      targetId: config.id,
      detail: { reason, from: config.state },
    },
  );
  if (!moved)
    throw new ConflictError('Org sign-on changed. Reload and try again.', 'ORG_SSO_STATE');
  await revokeOrgSsoAccess(ctx, orgId);
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'platform_suspended', reason));
  return getOrgSso(ctx, orgId);
}
