import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { Grant } from '../../platform/authority.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keyedTagCount } from '../nfc/repo-keying.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import {
  type CancelledJob,
  cancelJobsOnDeviceChange,
  ringCancelledJobs,
  TAG_JOB_TABLE,
} from './device-job-cancel.ts';
import { kickScreen } from './live.ts';
import { adminActorOf, adminGrant, audited, SCAN_ADMIN_TABLES } from './repo-admin-grant.ts';
import { assertAdminConfigurationAuthority } from './repo-scanner-configuration-authority.ts';
import { addScannerRevoke } from './repo-scanner-state.ts';
import { getConsoleScanner } from './repo-scanners.ts';
import { addAdminDeviceRelease } from './repo-scanning-devices.ts';
import { loadScanner, scannerView } from './scanner-views.ts';

const REVOKE_CODES = { config: 'SCANNER_CHANGED', lineage: 'SCANNER_CHANGED' } as const;

/** Idempotent: a second revoke changes and audits nothing. `keyedTags` counts the tags the device keyed that are still active. */
export async function revokeScanner(
  ctx: ServiceContext,
  userId: string,
  id: string,
  authority: TenantPassWrite,
) {
  const db = ctx.env.DB;
  const row = await loadScanner(ctx, id, authority.mode);
  const keyedTags = await keyedTagCount(db, row.orgId, row.mode, id);
  const shown = async () => ({ ...(await scannerView(ctx, id)), keyedTags });
  if (row.revokedAt !== null) {
    await assertAdminConfigurationAuthority(
      db,
      row.orgId,
      {
        kind: 'admin',
        userId,
        authority,
        now: ctx.clock.now(),
      },
      { key: true },
    );
    return shown();
  }
  // Revoking is absolute, not derived from a read: configuration drift never blocks it.
  const g = adminGrant(
    ctx,
    'org_mode.scan.scanner.revoke',
    userId,
    authority,
    row.orgId,
    [],
    REVOKE_CODES,
    id,
    [...SCAN_ADMIN_TABLES, TAG_JOB_TABLE],
  );
  const cancelled = await cancelJobsOnDeviceChange(
    ctx,
    g,
    row.orgId,
    row.mode,
    [id],
    'DEVICE_REVOKED',
  );
  addScannerRevoke(g, id, ctx.clock.now());
  addAdminDeviceRelease(g, id);
  g.add(
    audited(g, ctx, {
      orgId: row.orgId,
      ...adminActorOf(authority, userId),
      action: 'scanner.revoke',
      targetType: 'scanner',
      targetId: id,
      detail: { keyedTags },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // A concurrent revoke won: the scanner is revoked, which is what was asked.
    if (
      error instanceof AppError &&
      error.code === REVOKE_CODES.lineage &&
      (await getConsoleScanner(db, id, authority.mode))?.revokedAt != null
    )
      return shown();
    throw error;
  }
  await ringCancelledJobs(ctx, cancelled);
  if (!isStaffDeviceRole(row.deviceRole)) await kickScreen(ctx, row.orgId, row.mode, id);
  return shown();
}

/** End with Remove its devices, and archive: every live device of the session is revoked in the session's own write. */
export async function addDeviceRevokes(
  g: Grant,
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  authority: TenantPassWrite,
  scannerIds: readonly string[],
): Promise<CancelledJob[]> {
  const cancelled = await cancelJobsOnDeviceChange(
    ctx,
    g,
    orgId,
    authority.mode,
    scannerIds,
    'DEVICE_REVOKED',
  );
  for (const id of scannerIds) {
    addScannerRevoke(g, id, ctx.clock.now());
    addAdminDeviceRelease(g, id);
    g.add(
      audited(g, ctx, {
        orgId,
        ...adminActorOf(authority, userId),
        action: 'scanner.revoke',
        targetType: 'scanner',
        targetId: id,
      }),
    );
  }
  return cancelled;
}
