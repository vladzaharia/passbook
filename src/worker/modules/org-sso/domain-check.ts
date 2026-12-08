import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { revokeOrgSsoAccess } from '../auth/sessions.ts';
import { checkDomain } from './dns.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';

/**
 * The one decision for a domain's proof record, for the job and the manual check alike. A good answer verifies or
 * restores it. An absent record suspends a verified domain at once. A resolver error says nothing about the domain:
 * it only counts toward the 50 h window, whose start a later check never moves. Another org already holding the
 * verified domain is `ORG_SSO_DOMAIN_TAKEN`.
 */
export async function decideDomain(
  ctx: ServiceContext,
  d: repo.DomainRow,
): Promise<'ok' | 'absent' | 'error'> {
  const db = ctx.env.DB;
  const result = await checkDomain(d.domain, d.token);
  const now = ctx.clock.now();
  const live = d.verified_at !== null && d.suspended_at === null;
  if (result === 'ok') {
    try {
      await repo.markDomainOk(db, d.id, now);
    } catch (e) {
      if (classifyD1Error(e)?.kind === 'unique')
        throw new ConflictError('Another org has verified this domain.', 'ORG_SSO_DOMAIN_TAKEN');
      throw e;
    }
  } else if (result === 'absent' && live) {
    await suspend(ctx, d, now, 'absent');
  } else {
    await repo.markDomainChecked(db, d.id, now, result === 'error');
    if (result === 'error' && live && now - (d.error_since ?? now) >= ORG_SSO_DOMAIN_WINDOW_MS)
      await suspend(ctx, d, now, 'resolver_errors');
  }
  return result;
}

/** Re-derives the config's state after its domains changed; a suspension ends the org's sign-on sessions and tells the admins. */
export async function syncOrg(ctx: ServiceContext, orgId: string): Promise<void> {
  const changed = await repo.syncState(ctx, orgId, ctx.clock.now(), ORG_SSO_DOMAIN_WINDOW_MS);
  if (changed !== 'suspended') return;
  await revokeOrgSsoAccess(ctx, orgId);
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'suspended'));
}

async function suspend(
  ctx: ServiceContext,
  d: repo.DomainRow,
  now: number,
  reason: 'absent' | 'resolver_errors',
): Promise<void> {
  const done = await repo.suspendDomain(ctx, d, now, reason, {
    actorType: 'system',
    actorId: null,
    orgId: d.org_id,
    action: 'org_sso.domain_suspended',
    targetType: 'org_sso_domain',
    targetId: d.id,
    detail: { domain: d.domain },
  });
  if (!done) return;
  await revokeOrgSsoAccess(ctx, d.org_id, d.domain);
  ctx.waitUntil(mailOrgSsoChange(ctx, d.org_id, 'domain_suspended', d.domain));
}
