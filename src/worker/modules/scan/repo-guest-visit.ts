import type { GuestVisit, IncludedGuest } from '../../../shared/contracts/scan-guest-visit.ts';
import type { Grant } from '../../platform/authority.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import type { ScanActor } from './actor.ts';
import { partyEventOnly } from './repo-party-target.ts';
import { scanRead, scanReadAuthority } from './repo-read-authority.ts';

export interface GuestDesk {
  scope: string;
  scanner: string;
  session: string;
  staff: string;
}

export function guestDeskCheck(desk: GuestDesk) {
  return tenantCheck(
    'config',
    `EXISTS (
    SELECT 1 FROM scanning_sessions ss JOIN scanning_devices sd ON sd.session_id=ss.id
    JOIN scan_events e ON e.org_id={org} AND e.mode={mode} AND e.id=?
    WHERE ss.id=? AND ss.org_id={org} AND ss.mode={mode} AND ss.status='active'
      AND sd.scanner_id=? AND ${partyEventOnly('e')})`,
    [desk.scope, desk.session, desk.scanner],
  );
}

export async function guestVisits(
  db: D1Database,
  actor: ScanActor,
  desk: GuestDesk,
  passId: string,
  now: number,
) {
  const auth = scanReadAuthority(actor, { now, extraChecks: [guestDeskCheck(desk)] });
  const rows = await scanRead(
    db,
    auth,
    `SELECT v.unit_id AS unitId, v.visit_id AS visitId,
      v.guest_no AS number, v.exit_id IS NULL AS inside,
      coalesce(v.exit_id IS NOT NULL AND v.return_until>?,0) AS canReturn
    FROM ${auth.rows}admission_guest_current v
    WHERE ${auth.present} AND v.org_id=ao.org_id AND v.mode=ao.mode
      AND v.scope_id=? AND v.pass_id=? ORDER BY v.guest_no`,
    [now, desk.scope, passId],
  ).all<Omit<IncludedGuest, 'inside' | 'canReturn'> & { inside: number; canReturn: number }>();
  return rows.results.map((v) => ({ ...v, inside: !!v.inside, canReturn: !!v.canReturn }));
}

export async function previousMovement(
  db: D1Database,
  actor: ScanActor,
  desk: GuestDesk,
  key: string,
  now: number,
) {
  const auth = scanReadAuthority(actor, { now, extraChecks: [guestDeskCheck(desk)] });
  return scanRead(
    db,
    auth,
    `SELECT m.id AS receiptId, m.unit_id AS unitId, m.visit_id AS visitId, m.direction
    FROM ${auth.rows}admission_guest_movements m
    WHERE ${auth.present} AND m.org_id=ao.org_id AND m.mode=ao.mode
      AND m.scope_id=? AND m.scanner_id=? AND m.session_id=? AND m.staff_id=? AND m.operation_key=?`,
    [desk.scope, desk.scanner, desk.session, desk.staff, key],
  ).first<Pick<GuestVisit, 'unitId' | 'visitId' | 'direction'> & { receiptId: string }>();
}

export function guestMovementCheck(desk: GuestDesk, move: GuestVisit, now: number) {
  return tenantCheck(
    'stale',
    `EXISTS(SELECT 1 FROM admission_guest_current v
    WHERE v.org_id={org} AND v.mode={mode} AND v.scope_id=?
      AND v.unit_id=? AND v.visit_id=? AND v.counted_from<=?
      AND ${move.direction === 'out' ? 'v.exit_id IS NULL' : 'v.counted_until<=? AND v.return_until>?'}
  )`,
    [desk.scope, move.unitId, move.visitId, now, ...(move.direction === 'out' ? [] : [now, now])],
  );
}

export function writeGuestMovement(
  g: Grant,
  desk: GuestDesk,
  move: GuestVisit,
  id: string,
  now: number,
) {
  g.insertSelect(
    'admission_guest_movements',
    [
      'id',
      'scope_id',
      'unit_id',
      'visit_id',
      'direction',
      'scanner_id',
      'session_id',
      'staff_id',
      'operation_key',
      'recorded_at',
    ],
    [
      id,
      desk.scope,
      move.unitId,
      move.visitId,
      move.direction,
      desk.scanner,
      desk.session,
      desk.staff,
      move.idempotencyKey,
      now,
    ],
  );
  g.assert('stale', [
    exists('admission_visits', {
      scope_id: desk.scope,
      unit_id: move.unitId,
      ...(move.direction === 'out' ? { id: move.visitId, exit_id: id } : { id, entry_id: id }),
    }),
  ]);
}
