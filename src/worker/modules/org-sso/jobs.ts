import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { decideDomain, syncOrg } from './domain-check.ts';
import * as repo from './repo.ts';

const INTERVAL_MS = 6 * 3_600_000;
const BATCH = 100;

/**
 * Minute hook: looks the proof record of each domain whose last check is older than the interval up (see
 * `decideDomain`), so a missed tick only delays it. A config left with no current domain is suspended. One failing
 * domain or org is logged with a code and the batch goes on.
 */
export async function checkOrgSsoDomains(ctx: ServiceContext): Promise<void> {
  const due = await repo.dueDomains(ctx.env.DB, ctx.clock.now() - INTERVAL_MS, BATCH);
  const orgs = new Set<string>();
  for (const d of due) {
    orgs.add(d.org_id);
    try {
      await decideDomain(ctx, d);
    } catch (e) {
      const code = e instanceof AppError ? e.code : 'ORG_SSO_JOB_FAILED';
      ctx.log.error('org_sso.domain_check', { orgId: d.org_id, code });
      // Stamp the failed row so it waits its interval; unstamped it would head every batch and starve the rest.
      await repo.markDomainChecked(ctx.env.DB, d.id, ctx.clock.now(), true).catch(() => {
        ctx.log.error('org_sso.domain_stamp', { orgId: d.org_id, code: 'ORG_SSO_STAMP_FAILED' });
      });
    }
  }
  for (const orgId of orgs) {
    try {
      await syncOrg(ctx, orgId);
    } catch {
      ctx.log.error('org_sso.sync', { orgId, code: 'ORG_SSO_SYNC_FAILED' });
    }
  }
}
