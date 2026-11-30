import { type Grant, jobGrant } from '../../platform/authority.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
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

interface Waiting {
  id: string;
  mode: 'live' | 'test';
  enrolment_revision: number;
  credential_source_id: string;
  version_id: string;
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
  const rows = await all<Waiting>(
    ctx.env.DB,
    `SELECT b.id, b.mode, b.enrolment_revision, b.credential_source_id, c.current_version_id AS version_id
     FROM wallet_provider_accounts b
     JOIN wallet_credentials c ON c.id = b.credential_source_id AND c.revoked_at IS NULL
       AND c.current_version_id IS NOT NULL
     JOIN wallet_provider_accounts o ON o.org_id = b.org_id AND o.mode = b.mode AND o.provider = b.provider
       AND o.brand_id IS NULL AND o.enabled_at IS NOT NULL AND o.revoked_at IS NULL AND o.platform_hold_at IS NULL
     WHERE b.org_id = ? AND b.provider = 'google' AND b.brand_id IS NOT NULL AND b.enabled_at IS NULL
       AND b.revoked_at IS NULL AND b.platform_hold_at IS NULL`,
    [orgId],
  );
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
      ctx.log.warn('wallet.brand_enrolment_follow_failed', {
        orgId,
        code: 'WALLET_BRAND_ENABLE_FAILED',
        error,
      });
    }
  }
  return enabled;
}
