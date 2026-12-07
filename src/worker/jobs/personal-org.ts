import { type Grant, jobGrant } from '../platform/authority.ts';
import type { Check } from '../platform/authority-checks.ts';
import { createJobContext, type ServiceContext } from '../platform/service-context.ts';

const TABLES = {
  'platform.job.personal_org.suspend': ['orgs', 'sessions'],
  'platform.job.personal_org.reactivate': ['orgs'],
} as const;

const PERSONAL_ORG_PURPOSES = Object.keys(TABLES);

/**
 * The `system:` grants the Polaris ID drain uses on a person's personal org when their `personal` entitlement
 * ends or returns: suspend and reactivate, nothing else. Fixed purposes and tables; the job context never leaves
 * this function, and `tools/authority-scope.ts` allows only `modules/orgs/repo-personal-lapse.ts` to import it.
 */
export function personalOrgGrant(
  ctx: ServiceContext,
  purpose: keyof typeof TABLES,
  checks: Check[] = [],
): Grant {
  const job: ServiceContext = {
    ...createJobContext(ctx.env, 'personal-org', {
      clock: ctx.clock,
      log: ctx.log,
      allowedPurposes: PERSONAL_ORG_PURPOSES,
    }),
    ids: ctx.ids,
    requestId: ctx.requestId,
    waitUntil: ctx.waitUntil,
  };
  return jobGrant(job, {
    job: 'personal-org',
    purpose,
    codes: {},
    checks,
    tables: TABLES[purpose],
  });
}
