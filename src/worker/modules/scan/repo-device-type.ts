import type { z } from 'zod';
import type {
  AppliedType,
  DeviceTypeStatusSchema,
} from '../../../shared/contracts/scan-device-type.ts';
import {
  columnsOf,
  type DeviceType,
  isCustomerRole,
  isMonitorRole,
  isStaffDeviceRole,
} from '../../../shared/scan-roles.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { lt, maxNow, type SetValue } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';

/** The `display` kind is only for a Customer or Monitor screen (the 0297 CHECK); any other role is a `device`. */
const isScreenRole = (role: string) => isCustomerRole(role) || isMonitorRole(role);

export interface TypeSwitchWrite {
  scannerId: string;
  historyId: string;
  sessionId: string;
  from: DeviceType;
  to: DeviceType;
  /** False for a same-type layout or kiosk-settings change: no history row, so no side effects. */
  record: boolean;
  kind: string;
  /** A change of trust class always ends the staff binding, whatever the earlier read saw. */
  unbind: boolean;
  /** `settings` JSON when a kiosk body is saved; absent leaves it. */
  settings: string | undefined;
  overrides: unknown;
  effectiveSurface: string;
  epochBefore: number;
  contactBefore: number | null;
  actorUserId: string | null;
  now: number;
}

/**
 * The one batch of a switch, in order: the history row, the scanner's role (and binding), then the device's
 * layout. The history insert carries the side effects (help, push, handles, feed) through its trigger
 * (0490), so they commit or fail with the role change.
 */
export function addTypeSwitch(g: Grant, w: TypeSwitchWrite): GrantedStatement[] {
  return switchStatements(g, w, { require: 'one' });
}

/**
 * The bulk switch's variant: no per-row lineage checks. A batch that fences every row in one check of its own
 * cannot carry two lineage checks per device through the grant insert's bind budget.
 */
export function addFencedTypeSwitch(g: Grant, w: TypeSwitchWrite): GrantedStatement[] {
  return switchStatements(g, w, {});
}

function switchStatements(
  g: Grant,
  w: TypeSwitchWrite,
  one: { require?: 'one' },
): GrantedStatement[] {
  const cols = columnsOf(w.to);
  const kind = w.kind === 'display' && !isScreenRole(cols.deviceRole) ? 'device' : w.kind;
  const set: Record<string, SetValue> = {
    device_role: cols.deviceRole,
    kind,
    updated_at: maxNow(w.now),
    ...(w.unbind ? CLEAR_STAFF_BINDING : {}),
    ...(w.settings === undefined ? {} : { settings: w.settings }),
  };
  // The history row goes first: its trigger cancels the device's open help, and the feed names the
  // requester's class from the scanner's role, which must still be the one the request was raised under.
  return [
    ...(w.record ? [historyRow(g, w)] : []),
    g.update('scanners', {
      set,
      inc: ['setup_revision'],
      where: { id: w.scannerId },
      ...one,
    }),
    g.update('scanning_devices', {
      set: {
        surface: cols.surface,
        effective_surface: w.effectiveSurface,
        overrides: JSON.stringify(w.overrides),
        // A device that stops being a plain scan device is no longer a person's staff-link device (the cap trigger and sign-out revocation key on it).
        ...(isStaffDeviceRole(cols.deviceRole) && kind === 'device' ? {} : { staff_user_id: null }),
      },
      where: { scanner_id: w.scannerId },
      ...one,
    }),
  ];
}

function historyRow(g: Grant, w: TypeSwitchWrite): GrantedStatement {
  return g.insertSelect(
    'scanner_type_changes',
    [
      'id',
      'scanner_id',
      'session_id',
      'from_type',
      'to_type',
      'epoch_before',
      'contact_before',
      'at',
      'actor_user_id',
    ],
    [
      w.historyId,
      w.scannerId,
      w.sessionId,
      w.from,
      w.to,
      w.epochBefore,
      w.contactBefore,
      w.now,
      w.actorUserId,
    ],
  );
}

type Status = z.infer<typeof DeviceTypeStatusSchema>;
interface ChangeRow {
  at: number;
  applied_at: number | null;
  applied_ok: number | null;
  applied_reason: string | null;
  refused_offline: number;
}

/** The newest change of the device, as the status the admin sees: pending until the device answers. */
export async function latestTypeStatus(
  db: D1Database,
  orgId: string,
  mode: string,
  scannerId: string,
): Promise<Status | null> {
  const row = await first<ChangeRow>(
    db,
    `SELECT at, applied_at, applied_ok, applied_reason, refused_offline FROM scanner_type_changes
     WHERE org_id = ? AND mode = ? AND scanner_id = ? ORDER BY at DESC, id DESC LIMIT 1`,
    [orgId, mode, scannerId],
  );
  if (!row) return null;
  const reason = ['unknown-type', 'unsupported', 'error'].includes(row.applied_reason ?? '')
    ? (row.applied_reason as 'unknown-type' | 'unsupported' | 'error')
    : null;
  return {
    state: row.applied_ok === null ? 'pending' : row.applied_ok === 1 ? 'applied' : 'failed',
    requestedAt: row.at,
    appliedAt: row.applied_at,
    reason: row.applied_ok === 0 ? reason : null,
    ...(row.refused_offline > 0 ? { refusedOffline: row.refused_offline } : {}),
  };
}

type Scope = { id: string; orgId: string; mode: string };

export interface LatestChange {
  id: string;
  at: number;
  to_type: string;
  epoch_before: number;
  applied_at: number | null;
}

/** The device's newest change; the row an answer or a refused read may touch. */
export const latestChange = (db: D1Database, s: Scope) =>
  first<LatestChange>(
    db,
    `SELECT id, at, to_type, epoch_before, applied_at FROM scanner_type_changes
     WHERE org_id = ? AND mode = ? AND scanner_id = ? ORDER BY at DESC, id DESC LIMIT 1`,
    [s.orgId, s.mode, s.id],
  );

/** Holds only while `c` is still the scanner's newest change (evaluated in the grant, so a switch in between refuses). */
export const stillLatest = (scannerId: string, c: LatestChange) =>
  rawCheck(
    'lineage',
    `NOT EXISTS (SELECT 1 FROM scanner_type_changes n WHERE n.scanner_id = ?
       AND (n.at > ? OR (n.at = ? AND n.id > ?)))`,
    [scannerId, c.at, c.at, c.id],
  );

/** Holds only while the scanner's `config_epoch` has reached the epoch a device claims to have applied. */
export const epochReached = (scannerId: string, claimed: number) =>
  rawCheck(
    'lineage',
    'NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = ? AND s.config_epoch < ?)',
    [scannerId, claimed],
  );

/**
 * The device's answer to its newest change: it counts only for that row, only for the type it moved to, and
 * only from an epoch past the one before the switch (a stale report from before it is ignored). The first
 * answer stands.
 */
export const addApplied = (
  g: Grant,
  scannerId: string,
  c: LatestChange,
  a: AppliedType,
  now: number,
): GrantedStatement =>
  g.update('scanner_type_changes', {
    set: {
      applied_at: now,
      applied_ok: a.ok ? 1 : 0,
      applied_reason: a.reason ?? null,
      fallback: a.fallback ?? null,
    },
    where: {
      id: c.id,
      scanner_id: scannerId,
      applied_at: null,
      to_type: a.type,
      epoch_before: lt(a.configEpoch),
    },
  });

export interface OpenTypeChange {
  id: string;
  from_type: DeviceType;
  to_type: DeviceType;
  contact_before: number | null;
  at: number;
  applied_at: number | null;
  /** The server's first contact with the device after the change (stamped with its last-seen write). */
  reached_at: number | null;
  /** The next change of the same device: it supersedes this one. */
  next_at: number | null;
}

/** Changes of the device switched after `since - maxWindowMs`, oldest first; the caller closes each window. */
export const openTypeChanges = (db: D1Database, s: Scope, since: number, maxWindowMs: number) =>
  all<OpenTypeChange>(
    db,
    `SELECT c.id, c.from_type, c.to_type, c.contact_before, c.at, c.applied_at, c.reached_at,
       (SELECT MIN(n.at) FROM scanner_type_changes n WHERE n.scanner_id = c.scanner_id
          AND (n.at > c.at OR (n.at = c.at AND n.id > c.id))) AS next_at
     FROM scanner_type_changes c
     WHERE c.org_id = ? AND c.mode = ? AND c.scanner_id = ? AND c.at > ?
     ORDER BY c.at, c.id`,
    [s.orgId, s.mode, s.id, since - maxWindowMs],
  );

/** One queued read refused for crossing the change. */
export const addRefused = (g: Grant, scannerId: string, changeId: string): GrantedStatement =>
  g.update('scanner_type_changes', {
    inc: ['refused_offline'],
    where: { id: changeId, scanner_id: scannerId },
  });

/** The network (/24 or /64 prefix) the device last called from, when it has. */
export async function lastIpPrefix(
  db: D1Database,
  orgId: string,
  scannerId: string,
): Promise<string | null> {
  const row = await first<{ p: string | null }>(
    db,
    'SELECT last_ip_prefix AS p FROM scanners WHERE id = ? AND org_id = ?',
    [scannerId, orgId],
  );
  return row?.p ?? null;
}

/** `lastIpPrefix` for many devices of one org in one read; a device with no prefix is absent. */
export async function lastIpPrefixes(
  db: D1Database,
  orgId: string,
  scannerIds: string[],
): Promise<Map<string, string>> {
  const rows = await all<{ id: string; p: string }>(
    db,
    `SELECT id, last_ip_prefix AS p FROM scanners
      WHERE org_id = ? AND last_ip_prefix IS NOT NULL AND id IN (SELECT value FROM json_each(?))`,
    [orgId, JSON.stringify(scannerIds)],
  );
  return new Map(rows.map((r) => [r.id, r.p]));
}

/** The device this one replaced, only once that device is revoked as removed: a code minted but not yet redeemed names nobody. */
export async function replacedBy(db: D1Database, id: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT o.id FROM scanners s JOIN scanners o ON o.id = s.replaces_id
     WHERE s.id = ? AND o.revoked_at IS NOT NULL AND o.revoked_reason = 'removed'`,
    [id],
  );
  return row?.id ?? null;
}
