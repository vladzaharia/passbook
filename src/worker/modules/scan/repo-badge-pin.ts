import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { first } from '../../platform/db.ts';

/** A person's personal badge PIN as stored: a hash, never the PIN. Null fields when none is set. */
export interface BadgePinRow {
  hash: string | null;
  setAt: number | null;
  macVersion: number | null;
}

export async function getBadgePin(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<BadgePinRow | null> {
  const row = await first<{
    badge_pin_hash: string | null;
    badge_pin_set_at: number | null;
    badge_pin_mac_version: number | null;
  }>(
    db,
    'SELECT badge_pin_hash, badge_pin_set_at, badge_pin_mac_version FROM scan_staff WHERE id = ? AND org_id = ?',
    [staffId, orgId],
  );
  return row
    ? {
        hash: row.badge_pin_hash,
        setAt: row.badge_pin_set_at,
        macVersion: row.badge_pin_mac_version,
      }
    : null;
}

/**
 * Sets or replaces the personal PIN on a grant. A trigger moves the person's `auth_epoch`, which ends their bindings.
 * `previousSetAt` is the stored set-at: the new one is `max(now, previous + 1)`, so a set always differs from a rehash.
 * The MAC root version is required: a null one would count as the evidence root and block its retirement.
 */
export const addBadgePinSet = (
  g: Grant,
  input: {
    staffId: string;
    hash: string;
    macVersion: number;
    now: number;
    previousSetAt: number | null;
    when?: GrantCond[];
  },
): GrantedStatement => {
  if (!Number.isInteger(input.macVersion)) throw new TypeError('Badge PIN needs a macVersion.');
  return g.update('scan_staff', {
    set: {
      badge_pin_hash: input.hash,
      badge_pin_set_at: Math.max(input.now, (input.previousSetAt ?? Number.NEGATIVE_INFINITY) + 1),
      badge_pin_mac_version: input.macVersion,
      updated_at: maxNow(input.now),
    },
    where: { id: input.staffId },
    require: 'one',
    ...(input.when ? { when: input.when, returning: ['id'] } : {}),
  });
};

/** Resets the personal PIN to none (an admin reset). Same trigger as `addBadgePinSet`. */
export const addBadgePinClear = (
  g: Grant,
  input: { staffId: string; now: number },
): GrantedStatement =>
  g.update('scan_staff', {
    set: {
      badge_pin_hash: null,
      badge_pin_set_at: null,
      badge_pin_mac_version: null,
      updated_at: maxNow(input.now),
    },
    where: { id: input.staffId },
    require: 'one',
  });
