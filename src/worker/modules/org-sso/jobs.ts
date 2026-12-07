import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { checkDomain } from './dns.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';

const HOUR = 3_600_000;
const BATCH = 100;

/** Minute hook that acts once an hour, so the cron triggers stay as they are. */
export async function hourlyOrgSsoDomains(ctx: ServiceContext): Promise<void> {
  if (new Date(ctx.clock.now()).getUTCMinutes() !== 7) return;
  await checkOrgSsoDomains(ctx);
}

/**
 * Looks each domain's proof record up. An absent record suspends a verified domain at once; resolver errors suspend it
 * once they have run for the 50 h window. A config left with no current domain is suspended.
 */
export async function checkOrgSsoDomains(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const start = ctx.clock.now();
  const due = await repo.dueDomains(db, start - HOUR + 60_000, BATCH);
  const orgs = new Set<string>();
  for (const d of due) {
    const now = ctx.clock.now();
    const result = await checkDomain(d.domain, d.token);
    try {
      if (result === 'ok') {
        await repo.markDomainOk(db, d.id, now);
      } else if (result === 'absent' && d.verified_at !== null && d.suspended_at === null) {
        await suspend(ctx, d, now, 'absent');
      } else {
        await repo.markDomainChecked(db, d.id, now, result === 'error');
        const since = d.error_since ?? now;
        if (
          result === 'error' &&
          d.verified_at !== null &&
          d.suspended_at === null &&
          now - since >= ORG_SSO_DOMAIN_WINDOW_MS
        )
          await suspend(ctx, d, now, 'resolver_errors');
      }
    } catch (e) {
      // Two orgs cannot both hold a verified domain; the loser stays unverified and is logged.
      const code =
        classifyD1Error(e)?.kind === 'unique' ? 'ORG_SSO_DOMAIN_CONFLICT' : 'ORG_SSO_JOB_FAILED';
      ctx.log.error('org_sso.domain_check', { orgId: d.org_id, code });
    }
    orgs.add(d.org_id);
  }
  for (const orgId of orgs) {
    const changed = await repo.syncState(ctx, orgId, ctx.clock.now(), ORG_SSO_DOMAIN_WINDOW_MS);
    if (changed === 'suspended') ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'suspended'));
  }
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
  if (done) ctx.waitUntil(mailOrgSsoChange(ctx, d.org_id, 'domain_suspended', d.domain));
}
