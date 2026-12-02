import { type Grant, jobGrant } from '../../platform/authority.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError } from '../../platform/errors-core.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { brandsAwaitingOrg } from './repo-brand-follow.ts';
import {
  commitEnrolmentStep,
  ENROLMENT_TABLES,
  type EnrolmentStep,
  freshCheckId,
} from './repo-enrolments.ts';

/** Who turns the brand enrolments On: a member's request grant on the org enable, else the system job. */
export interface FollowAs {
  mode: 'live' | 'test';
  grant: () => Grant;
  actor: EnrolmentStep['event']['actor'];
}

/**
 * A brand's Google enrolment follows the org's: while the org enrolment is On, each brand enrolment that is Off,
 * unheld and has a checked source is turned On by the system (0346 lets only this purpose do it, and only then).
 */
export async function followOrgEnrolment(
  ctx: ServiceContext,
  orgId: string,
  as?: FollowAs,
): Promise<number> {
  const rows = await brandsAwaitingOrg(ctx.env.DB, orgId);
  let enabled = 0;
  for (const row of rows) {
    const now = ctx.clock.now();
    const checkId = await freshCheckId(ctx.env.DB, row.credential_source_id, row.version_id, now);
    if (checkId === null || (as && row.mode !== as.mode)) continue;
    const g =
      as?.grant() ??
      jobGrant(ctx, {
        purpose: 'org_mode.job.wallet.brand_enrolment_enable',
        job: 'wallet-brand-enrolment',
        orgId,
        mode: row.mode,
        tables: ENROLMENT_TABLES,
        codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
      });
    try {
      await commitEnrolmentStep(ctx, g, {
        accountId: row.id,
        isNew: false,
        provider: 'google',
        expectedRevision: row.enrolment_revision,
        revision: row.enrolment_revision + 1,
        event: {
          id: ctx.ids.id(),
          kind: 'enable',
          credentialId: row.credential_source_id,
          checkId,
          actor: as?.actor ?? { type: 'system', id: null },
          createdAt: now,
        },
        set: { enabled_at: now },
      });
      enabled++;
    } catch (error) {
      // A concurrent step moved the row; the next org enable or source check tries again.
      ctx.log.error('wallet.brand_enrolment_follow_failed', {
        orgId,
        accountId: row.id,
        code: error instanceof AppError ? error.code : 'WALLET_BRAND_ENABLE_FAILED',
        d1: classifyD1Error(error)?.kind,
      });
    }
  }
  return enabled;
}
