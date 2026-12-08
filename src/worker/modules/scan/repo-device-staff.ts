import { grant } from '../../platform/authority.ts';
import { type Check, epochIs, exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { gt, inList, maxNow } from '../../platform/authority-expr.ts';
import { run } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { RACE_STAFF_BIND, RACE_STAFF_UNBIND } from './race-tags.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { releaseClaims } from './repo-help-transition.ts';
import { deleteSubscription } from './repo-push.ts';
import { bindingNotEnded } from './repo-staff-binding-check.ts';
import { CLEAR_BADGE_BINDING, CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';
import { staffLimitsOf } from './staff-limits.ts';

type Db = D1Database;

/** Why a binding ended before it expired: the person changed, not the clock. */
export type BindingEndReason =
  | 'removed'
  | 'disabled'
  | 'pin_changed'
  | 'auth_epoch'
  | 'badge_ended'
  | 'unlinked';

/** Why a bind or unbind was refused rather than applied; the codes keep the staff-sign-in contract. */
export const STAFF_CODES = { config: 'SCAN_STAFF_CHANGED', lineage: 'SCAN_STAFF_CHANGED' } as const;

/** No device row: the scanner is not part of a scanning session (a legacy standalone). */
const unsessioned = (scannerId: string): Check =>
  tenantCheck(
    'config',
    'NOT EXISTS (SELECT 1 FROM scanning_devices d WHERE d.scanner_id = ? AND d.org_id = {org} AND d.mode = {mode})',
    [scannerId],
  );

/**
 * Bind while the credential, the scanner configuration, the verified staff PIN and the scanning
 * session are the ones the sign-in was derived from. Anything else is a classified refusal.
 */
export function bindChecks(
  scanner: ScannerRow,
  staff: { id: string; authEpoch: number },
  session: { id: string; configEpoch: number } | undefined,
  /** The device roles this bind accepts: each caller names its own, so one widening cannot reach the other. */
  roles: readonly string[],
): Check[] {
  const epochs = scannerEpochsOf(scanner);
  return [
    epochIs('scanners', scanner.id, 'config_epoch', epochs.config),
    exactlyOne(
      'scanners',
      {
        id: scanner.id,
        device_role: inList([...roles]),
        kind: inList(['device', 'display']),
        revoked_at: null,
      },
      undefined,
      'config',
    ),
    rowIs('scan_staff', staff.id, { auth_epoch: staff.authEpoch, disabled_at: null }, 'config'),
    ...(session
      ? [
          rowIs(
            'scanning_sessions',
            session.id,
            { config_epoch: session.configEpoch, status: 'active' },
            'config',
          ),
          exactlyOne('scanning_devices', { scanner_id: scanner.id, session_id: session.id }),
        ]
      : [unsessioned(scanner.id)]),
  ];
}

export async function bindStaff(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: { id: string; authEpoch: number },
  session?: { id: string; configEpoch: number },
  /** A Manager who signed in by PIN alone: door authority until their PIN is confirmed again. */
  door = false,
): Promise<void> {
  const epochs = scannerEpochsOf(scanner);
  const now = ctx.clock.now();
  const checks = bindChecks(scanner, staff, session, ['scan', 'kiosk']);
  const g = grant(ctx, {
    purpose: 'org_mode.scan.staff.bind',
    principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
    checks,
    target: staff.id,
    codes: STAFF_CODES,
  });
  g.update('scanners', {
    tag: RACE_STAFF_BIND,
    set: {
      ...CLEAR_BADGE_BINDING,
      staff_via: 'pin',
      staff_factor: 'staff-pin',
      staff_pin_kind: door ? 'door' : 'staff',
      staff_id: staff.id,
      staff_since: now,
      staff_auth_epoch: staff.authEpoch,
      staff_seen_at: now,
      staff_confirmed_at: door ? null : now,
      staff_until: null,
      staff_ended_by: null,
      staff_ended_at: null,
      updated_at: maxNow(now),
    },
    where: { id: scanner.id },
    returning: ['id'],
  });
  // A refusal as `actor` is classified by the caller (`scannerRefusal`): only a lost credential unpairs.
  await g.commit();
}

/**
 * Clear the observed binding. A scanner whose credential moved on, or whose binding is already
 * gone, is left alone: ending a binding only ever reduces access. It takes the caller's context so
 * the grant reads the request clock, never the wall clock. A `reason` (the binding was ended for the
 * person's sake, not by idle expiry) writes one audit row in the same batch, only while that binding
 * is still the one on the row, so two requests ending it record it once.
 */
export async function unbindStaff(
  ctx: ServiceContext,
  scanner: ScannerRow,
  reason?: BindingEndReason,
): Promise<void> {
  if (scanner.staffId === null) return;
  const epochs = scannerEpochsOf(scanner);
  const g = grant(ctx, {
    purpose: 'org_mode.scan.staff.unbind',
    principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
    target: scanner.id,
  });
  if (reason)
    grantedAudit(
      g,
      ctx,
      {
        orgId: scanner.orgId,
        actorType: 'scanner',
        actorId: scanner.id,
        action: 'scan.staff_binding.ended',
        targetType: 'scan_staff',
        targetId: scanner.staffId,
        detail: { reason },
      },
      [
        exists('scanners', {
          id: scanner.id,
          staff_id: scanner.staffId,
          staff_since: scanner.staffSince,
          staff_auth_epoch: scanner.staffAuthEpoch,
        }),
      ],
    );
  g.update('scanners', {
    tag: RACE_STAFF_UNBIND,
    set: {
      ...CLEAR_STAFF_BINDING,
    },
    inc: ['updated_at'],
    where: {
      id: scanner.id,
      staff_id: scanner.staffId,
      staff_since: scanner.staffSince,
      staff_auth_epoch: scanner.staffAuthEpoch,
    },
    returning: ['id'],
  });
  let results: D1Result[];
  try {
    results = await g.commit();
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    ctx.log.info('scan.staff_unbind_refused', { scannerId: scanner.id, code: error.code });
    return;
  }
  if (results.at(-1)?.results.length === 1) {
    const staffId = scanner.staffId;
    scanner.updatedAt += 1;
    scanner.staffId = null;
    scanner.staffSince = null;
    scanner.staffAuthEpoch = 0;
    scanner.staffSeenAt = null;
    scanner.staffConfirmedAt = null;
    scanner.staffUntil = null;
    scanner.staffVia = null;
    scanner.staffFactor = null;
    scanner.staffPinKind = null;
    scanner.staffBadgeId = null;
    scanner.staffBadgeCredentialGeneration = null;
    scanner.staffBadgeLifecycleGeneration = null;
    scanner.staffLevel = null;
    scanner.staffStepLevel = null;
    scanner.staffStepSeenAt = null;
    await releaseClaims(ctx.env.DB, { orgId: scanner.orgId, scannerId: scanner.id, staffId });
    await deleteSubscription(ctx.env.DB, scanner.orgId, scanner.id, staffId);
  }
}

export async function touchStaff(
  db: Db,
  scanner: ScannerRow,
  now: number,
  everyMs: number,
): Promise<void> {
  await run(
    db,
    `UPDATE scanners SET staff_seen_at = ?
     WHERE id = ? AND token_hash IS ? AND staff_id IS ? AND staff_since IS ?
       AND staff_id IS NOT NULL AND staff_seen_at <= ?`,
    [now, scanner.id, scanner.tokenHash, scanner.staffId, scanner.staffSince, now - everyMs],
  );
}

/**
 * Move the binding's PIN proof to now and, with `until`, its end. Applies only to the binding that was
 * read (same person, same sign-in, same end), so two extends cannot both add an hour.
 */
export async function confirmStaff(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: { id: string; authEpoch: number },
  until?: number,
): Promise<boolean> {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.scan.staff.confirm',
    checks: [
      rowIs('scan_staff', staff.id, { auth_epoch: staff.authEpoch, disabled_at: null }, 'staff'),
      exactlyOne(
        'scanners',
        {
          id: scanner.id,
          staff_id: staff.id,
          staff_auth_epoch: staff.authEpoch,
          staff_seen_at: gt(now - staffLimitsOf(scanner.deviceRole).idleMs - 1),
        },
        undefined,
        'staff',
      ),
      bindingNotEnded(scanner.id, now, scanner.deviceRole),
    ],
    principal: {
      kind: 'scanner',
      scannerId: scanner.id,
      credentialEpoch: scannerEpochsOf(scanner).credential,
    },
    target: scanner.id,
  });
  g.update('scanners', {
    set: {
      staff_confirmed_at: now,
      ...(until === undefined ? {} : { staff_until: until }),
    },
    where: {
      id: scanner.id,
      staff_id: scanner.staffId,
      staff_since: scanner.staffSince,
      staff_until: scanner.staffUntil,
    },
    returning: ['id'],
  });
  const results = await g.commit();
  return results.at(-1)?.results.length === 1;
}

/** Who ended this device's binding from elsewhere (D28), until the next sign-in clears it. */
export async function readStaffEnded(
  db: Db,
  scannerId: string,
): Promise<{ by: string; at: number } | null> {
  const row = await db
    .prepare('SELECT staff_ended_by AS by, staff_ended_at AS at FROM scanners WHERE id = ?')
    .bind(scannerId)
    .first<{ by: string | null; at: number | null }>();
  return row?.by != null && row.at != null ? { by: row.by, at: row.at } : null;
}

/** Whether a scanner is a device of this scanning session. */
export async function isSessionDevice(
  db: Db,
  scannerId: string,
  sessionId: string,
  orgId: string,
  mode: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT 1 AS ok FROM scanning_devices WHERE scanner_id = ? AND session_id = ? AND org_id = ? AND mode = ?',
    )
    .bind(scannerId, sessionId, orgId, mode)
    .first();
  return row !== null;
}
