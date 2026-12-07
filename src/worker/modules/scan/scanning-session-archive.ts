import { rowIs } from '../../platform/authority-checks.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { type CancelledJob, ringCancelledJobs, TAG_JOB_TABLE } from './device-job-cancel.ts';
import { kickScreen } from './live.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  SCAN_ADMIN_TABLES,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { sessionDevicesAre } from './repo-scanner-configuration-sync.ts';
import { scanningDeviceRows } from './repo-scanning-devices.ts';
import { liveHelpCount, sessionLastActivityAt } from './repo-scanning-session-archive.ts';
import { addScanningSessionUpdate, type ScanningSessionRow } from './repo-scanning-sessions.ts';
import { addDeviceRevokes } from './scanning-device-revocation.ts';
import { assertSessionWriteCountAuthority } from './scanning-session-authority.ts';
import type { SessionReadAuthority } from './scanning-session-dto.ts';
import { loadScanningSession, scanningSessionDetailForAuthority } from './scanning-sessions.ts';

/** An active session with no activity for this long may be archived. */
export const ARCHIVE_IDLE_MS = 24 * 60 * 60 * 1000;

const CODES = {
  config: 'SCANNING_SESSION_CHANGED',
  lineage: 'SCANNING_SESSION_CHANGED',
  stale: 'SCANNING_SESSION_CHANGED',
} as const;

async function authorized(
  ctx: ServiceContext,
  userId: string,
  id: string,
  authority: TenantPassWrite,
  countAuthority: SessionReadAuthority,
) {
  assertSessionWriteCountAuthority(userId, authority, countAuthority);
  if (countAuthority.orgId !== authority.orgId || countAuthority.mode !== authority.mode)
    throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
  return loadScanningSession(ctx, id, authority.mode, authority.orgId);
}

/** Signs a session's devices out in the session's own write (frees their seats); the one place "move devices" will replace. */
export async function addSessionDeviceSignOut(
  g: Parameters<typeof addDeviceRevokes>[0],
  ctx: ServiceContext,
  row: ScanningSessionRow,
  actorId: string,
  authority: TenantPassWrite,
  devices: readonly { scanner_id: string; revoked_at: number | null }[],
): Promise<CancelledJob[]> {
  return addDeviceRevokes(
    g,
    ctx,
    row.org_id,
    actorId,
    authority,
    devices.filter((d) => d.revoked_at === null).map((d) => d.scanner_id),
  );
}

/**
 * Archive: end the session if needed, sign its devices out, cancel its open help (a trigger),
 * hide it and make it read-only. A repeat changes and audits nothing.
 */
export async function archiveScanningSession(
  ctx: ServiceContext,
  userId: string,
  id: string,
  authority: TenantPassWrite,
  countAuthority: SessionReadAuthority,
) {
  const row = await authorized(ctx, userId, id, authority, countAuthority);
  if (row.archived_at === null) await commitArchive(ctx, userId, row, authority);
  return scanningSessionDetailForAuthority(ctx, id, row.mode, countAuthority);
}

async function commitArchive(
  ctx: ServiceContext,
  userId: string,
  row: ScanningSessionRow,
  authority: TenantPassWrite,
) {
  const now = ctx.clock.now();
  if (
    row.status === 'active' &&
    now - (await sessionLastActivityAt(ctx.env.DB, row)) < ARCHIVE_IDLE_MS
  )
    throw new ConflictError(
      'This session is in use. Pause or end it first.',
      'SCANNING_SESSION_IN_USE',
    );
  const devices = await scanningDeviceRows(ctx.env.DB, row.org_id, row.id);
  const help = await liveHelpCount(ctx.env.DB, row);
  const g = adminGrant(
    ctx,
    'org_mode.scan.session.archive',
    userId,
    authority,
    row.org_id,
    [
      sessionEpoch(row.id, row.config_epoch),
      rowIs('scanning_sessions', row.id, { archived_at: null }, 'stale'),
      sessionDevicesAre(row.id, devices),
    ],
    CODES,
    row.id,
    [...SCAN_ADMIN_TABLES, TAG_JOB_TABLE],
  );
  addScanningSessionUpdate(
    g,
    row.id,
    {
      archived_at: now,
      status: 'ended',
      // An ended session lets go of its template, as End does.
      setup_template_id: null,
      hours_next_at: null,
    },
    now,
  );
  const cancelled = await addSessionDeviceSignOut(g, ctx, row, userId, authority, devices);
  g.add(
    audited(g, ctx, {
      orgId: row.org_id,
      ...adminActorOf(authority, userId),
      action: 'scanning.session_archive',
      targetType: 'scanning_session',
      targetId: row.id,
      detail: {
        fromStatus: row.status,
        devices: devices.filter((d) => d.revoked_at === null).length,
        help,
      },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // A concurrent archive won: it is archived, which is what was asked.
    if ((await loadScanningSession(ctx, row.id, row.mode, row.org_id)).archived_at === null)
      throw error;
    return;
  }
  await ringCancelledJobs(ctx, cancelled);
  await Promise.all(devices.map((d) => kickScreen(ctx, row.org_id, row.mode, d.scanner_id)));
}

/** Restore un-hides the session. It stays ended and its devices stay signed out. A repeat changes nothing. */
export async function restoreScanningSession(
  ctx: ServiceContext,
  userId: string,
  id: string,
  authority: TenantPassWrite,
  countAuthority: SessionReadAuthority,
) {
  const row = await authorized(ctx, userId, id, authority, countAuthority);
  if (row.archived_at !== null) {
    const g = adminGrant(
      ctx,
      'org_mode.scan.session.restore',
      userId,
      authority,
      row.org_id,
      [rowIs('scanning_sessions', row.id, { archived_at: row.archived_at }, 'stale')],
      CODES,
      row.id,
    );
    addScanningSessionUpdate(g, row.id, { archived_at: null }, ctx.clock.now());
    g.add(
      audited(g, ctx, {
        orgId: row.org_id,
        ...adminActorOf(authority, userId),
        action: 'scanning.session_restore',
        targetType: 'scanning_session',
        targetId: row.id,
      }),
    );
    try {
      await g.commit();
    } catch (error) {
      // A concurrent restore won.
      if ((await loadScanningSession(ctx, row.id, row.mode, row.org_id)).archived_at !== null)
        throw error;
    }
  }
  return scanningSessionDetailForAuthority(ctx, id, row.mode, countAuthority);
}
