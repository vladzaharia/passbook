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
} from '../../../shared/scan-roles.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { maxNow, type SetValue } from '../../platform/authority-expr.ts';
import { all, first, run } from '../../platform/db.ts';

/** The `display` kind is only for a Customer or Monitor screen (the 0297 CHECK); any other role is a `device`. */
const isScreenRole = (role: string) => isCustomerRole(role) || isMonitorRole(role);

/** The columns the staff device keeps while signed in; a switch out of that class ends the binding. */
const UNBOUND = {
  staff_id: null,
  staff_since: null,
  staff_seen_at: null,
  staff_confirmed_at: null,
  staff_until: null,
  staff_auth_epoch: 0,
} as const;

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
  const cols = columnsOf(w.to);
  const set: Record<string, SetValue> = {
    device_role: cols.deviceRole,
    kind: w.kind === 'display' && !isScreenRole(cols.deviceRole) ? 'device' : w.kind,
    updated_at: maxNow(w.now),
    ...(w.unbind ? UNBOUND : {}),
    ...(w.settings === undefined ? {} : { settings: w.settings }),
  };
  // The history row goes first: its trigger cancels the device's open help, and the feed names the
  // requester's class from the scanner's role, which must still be the one the request was raised under.
  return [
    ...(w.record ? [historyRow(g, w)] : []),
    g.update('scanners', { set, where: { id: w.scannerId }, require: 'one' }),
    g.update('scanning_devices', {
      set: {
        surface: cols.surface,
        effective_surface: w.effectiveSurface,
        overrides: JSON.stringify(w.overrides),
      },
      where: { scanner_id: w.scannerId },
      require: 'one',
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

/**
 * The device's answer to its newest change: it counts only for that row, only for the type it moved to, and
 * only from an epoch past the one before the switch (a stale report from before it is ignored). The first
 * answer stands.
 */
export const markApplied = (db: D1Database, s: Scope, a: AppliedType, now: number) =>
  run(
    db,
    `UPDATE scanner_type_changes
     SET applied_at = ?, applied_ok = ?, applied_reason = ?, fallback = ?
     WHERE applied_at IS NULL AND to_type = ? AND epoch_before < ?
       AND id = (SELECT id FROM scanner_type_changes WHERE org_id = ? AND mode = ? AND scanner_id = ?
                 ORDER BY at DESC, id DESC LIMIT 1)`,
    [
      now,
      a.ok ? 1 : 0,
      a.reason ?? null,
      a.fallback ?? null,
      a.type,
      a.configEpoch,
      s.orgId,
      s.mode,
      s.id,
    ],
  );

export interface OpenTypeChange {
  id: string;
  from_type: DeviceType;
  to_type: DeviceType;
  contact_before: number | null;
  at: number;
  applied_at: number | null;
}

/** Changes the device had not applied when its oldest queued read was taken, oldest first. */
export const openTypeChanges = (db: D1Database, s: Scope, since: number) =>
  all<OpenTypeChange>(
    db,
    `SELECT id, from_type, to_type, contact_before, at, applied_at FROM scanner_type_changes
     WHERE org_id = ? AND mode = ? AND scanner_id = ? AND (applied_at IS NULL OR applied_at > ?)
     ORDER BY at, id`,
    [s.orgId, s.mode, s.id, since],
  );

/** Queued reads of one change that were refused for crossing it. */
export const addRefused = (db: D1Database, changeId: string, n: number) =>
  run(db, 'UPDATE scanner_type_changes SET refused_offline = refused_offline + ? WHERE id = ?', [
    n,
    changeId,
  ]);
