import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { gte, isNotNull } from '../../platform/authority-expr.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import {
  type CancelledJob,
  cancelJobsOnDeviceChange,
  TAG_JOB_TABLE,
} from '../scan/device-job-cancel.ts';
import { addScannerRevoke } from '../scan/repo-scanner-state.ts';
import { addAdminDeviceRelease } from '../scan/repo-scanning-devices.ts';
import type { OrgAdmin } from './repo-org-writes.ts';

export interface RevokedCounts {
  keys: number;
  scanners: number;
  invitations: number;
  developerInvitations: number;
  memberships: number;
  staff: number;
  endpoints: number;
}

/** A scanner the revoke ends: made, or paired again, since the time. */
export interface RevokedScanner {
  id: string;
  mode: string;
}

/** What `revokeOrgCredentialsSince` will touch: the users whose memberships it ends, the scanners, and the connections to rotate by hand. */
export async function credentialsSince(db: D1Database, orgId: string, since: number) {
  const users = await all<{ user_id: string }>(
    db,
    `SELECT DISTINCT user_id FROM org_memberships WHERE org_id = ? AND created_at >= ?`,
    [orgId, since],
  );
  const scanners = await all<RevokedScanner>(
    db,
    `SELECT id, mode FROM scanners WHERE org_id = ? AND revoked_at IS NULL AND (created_at >= ? OR paired_at >= ?)`,
    [orgId, since, since],
  );
  const connections = await all<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM connections WHERE org_id = ? AND updated_at >= ? ORDER BY name`,
    [orgId, since],
  );
  return { userIds: users.map((u) => u.user_id), scanners, connections };
}

/**
 * `org.org.credentials_revoke` held by a platform admin on the suspended org (the grant supplies `org_id`): one
 * batch that ends what the org gained since `since`. Every write is idempotent (`revoked_at IS NULL`), and the batch
 * aborts with `ORG_NOT_SUSPENDED` if the org is not suspended. Memberships end without the last-admin guard: reassign
 * an org admin before reactivating.
 */
export async function revokeOrgCredentialsSince(
  ctx: ServiceContext,
  orgId: string,
  since: number,
  scanners: readonly RevokedScanner[],
  admin: OrgAdmin,
  audit: AuditEntry,
): Promise<{ counts: RevokedCounts; cancelled: CancelledJob[] }> {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org.org.credentials_revoke',
    principal: {
      kind: 'platform',
      userId: admin.userId,
      sessionIdHash: admin.sessionId,
      orgId,
      inactiveOk: true,
    },
    target: orgId,
    checks: [exactlyOne('orgs', { status: 'suspended' })],
    codes: { lineage: 'ORG_NOT_SUSPENDED' },
    tables: [
      'api_keys',
      'scanners',
      'scanning_devices',
      'org_invitations',
      'developer_invitations',
      'org_memberships',
      'scan_staff',
      'scan_staff_badges',
      'webhook_endpoints',
      TAG_JOB_TABLE,
    ],
  });
  g.add(grantedAudit(g, ctx, audit));
  const open = { revoked_at: null };
  const keys = g.update('api_keys', {
    set: { revoked_at: now },
    where: { ...open, created_at: gte(since) },
    returning: ['id'],
  });
  // D15: a revoked device's live tag job ends here, with its audit row; the caller rings after the commit.
  const cancelled: CancelledJob[] = [];
  for (const mode of ['live', 'test'] as const)
    cancelled.push(
      ...(await cancelJobsOnDeviceChange(
        ctx,
        g,
        orgId,
        mode,
        scanners.filter((s) => s.mode === mode).map((s) => s.id),
        'DEVICE_REVOKED',
      )),
    );
  for (const s of scanners) {
    // Idempotent: a scanner revoked since the read is not a reason to fail the batch.
    addScannerRevoke(g, s.id, now, 'credentials_revoked', { require: false });
    addAdminDeviceRelease(g, s.id);
  }
  // A pending pair code on a scanner that stays open is no foothold either.
  g.update('scanners', {
    set: { pair_code_hash: null, pair_expires_at: null },
    where: { ...open, pair_code_hash: isNotNull() },
  });
  const invitations = g.update('org_invitations', {
    set: { revoked_at: now },
    where: { ...open, accepted_at: null, created_at: gte(since) },
    returning: ['id'],
  });
  const developerInvitations = g.update('developer_invitations', {
    set: { revoked_at: now },
    where: { ...open, accepted_at: null, created_at: gte(since) },
    returning: ['id'],
  });
  const memberships = g.update('org_memberships', {
    set: { revoked_at: now },
    where: { ...open, created_at: gte(since) },
    returning: ['id'],
  });
  // Staff added since, or whose PIN was set since, cannot sign in on a scanner that predates the time.
  const staffAdded = g.update('scan_staff', {
    set: { disabled_at: now, updated_at: now },
    where: { disabled_at: null, created_at: gte(since) },
    returning: ['id'],
  });
  const staffPin = g.update('scan_staff', {
    set: { disabled_at: now, updated_at: now },
    where: { disabled_at: null, pin_set_at: gte(since) },
    returning: ['id'],
  });
  // A badge linked since, or a PIN set since on a badge, would sign in as a staff member from before the time.
  const staffBadgePin = g.update('scan_staff', {
    set: { disabled_at: now, updated_at: now },
    where: { disabled_at: null, badge_pin_set_at: gte(since) },
    returning: ['id'],
  });
  g.update('scan_staff_badges', {
    set: { ended_at: now, end_cause: 'unlinked' },
    where: { ended_at: null, created_at: gte(since) },
  });
  const endpoints = g.update('webhook_endpoints', {
    set: { status: 'paused', updated_at: now },
    where: { status: 'active', updated_at: gte(since) },
    returning: ['id'],
  });
  const results = await g.commit();
  const n = (s: Parameters<typeof g.indexOf>[0]) => results[g.indexOf(s)]?.results.length ?? 0;
  const counts: RevokedCounts = {
    keys: n(keys),
    scanners: scanners.length,
    invitations: n(invitations),
    developerInvitations: n(developerInvitations),
    memberships: n(memberships),
    staff: n(staffAdded) + n(staffPin) + n(staffBadgePin),
    endpoints: n(endpoints),
  };
  return { counts, cancelled };
}
