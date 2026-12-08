import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { bumpIfStmt } from '../../platform/counters.ts';
import { first, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { notPreviewOnlySql } from '../developer/repo-fence.ts';
import { writeSystemValueStmt } from '../settings/repo.ts';
import { type StaffScope, staffUsableParams, staffUsableSql } from './staff-usable.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The org setting; the server writes `false` on a lockout, an admin writes `true`. */
export const PIN_ONLY_SETTING = 'scan.pinOnly';

const LOCKOUT_KEY = (orgId: string) => `${PIN_ONLY_SETTING}.lockout:${orgId}`;

/** The lockout the server wrote, and the admin's own setting (written later, it turns PIN-only back on). */
const flagStatements = (db: D1Database, orgId: string) => [
  stmt(db, "SELECT value, updated_at FROM settings WHERE scope = 'system' AND key = ?", [
    LOCKOUT_KEY(orgId),
  ]),
  stmt(db, 'SELECT value, updated_at FROM settings WHERE scope = ? AND key = ?', [
    `org:${orgId}`,
    PIN_ONLY_SETTING,
  ]),
];

/** Off when an admin set `false`, or a lockout stands that no later admin `true` has overridden. */
export function pinOnlyIsOff(lock: D1Result, setting: D1Result): boolean {
  const row = setting.results[0] as { value?: string; updated_at?: number } | undefined;
  if (row?.value === 'false') return true;
  const lockRow = lock.results[0] as { value?: string; updated_at?: number } | undefined;
  const locked = lockRow?.value;
  if (locked === undefined) return false;
  let at: number;
  try {
    at = (JSON.parse(locked) as { at: number }).at;
  } catch {
    // A lockout value that cannot be read counts from when it was written, or stands for good without that time.
    at = lockRow?.updated_at ?? Number.POSITIVE_INFINITY;
  }
  return !(row?.value === 'true' && (row.updated_at ?? 0) > at);
}

/** Whether PIN-only is off for the org, for the Staff tab. */
export async function pinOnlyOff(db: D1Database, orgId: string): Promise<boolean> {
  const [lock, setting] = await db.batch(flagStatements(db, orgId));
  return lock && setting ? pinOnlyIsOff(lock, setting) : false;
}

/** The number of active people (the budget scales with it). */
export const pinOnlyStaffCountStatement = (db: D1Database, orgId: string, mode: StaffScope) =>
  stmt(
    db,
    `SELECT COUNT(*) AS count FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL AND ${staffUsableSql(mode)}`,
    [orgId, ...staffUsableParams(mode)],
  );

/** The flag and the number of active people, in one batch. */
export const pinOnlyGateStatements = (db: D1Database, orgId: string, mode: StaffScope) => [
  ...flagStatements(db, orgId),
  pinOnlyStaffCountStatement(db, orgId, mode),
];

/** The counter every kiosk of an org spends from, so many kiosks cannot multiply guesses. */
export const kioskOrgDayKey = (orgId: string) => `scan:pinonly:d:kiosks:${orgId}`;

export const orgNameOf = (db: D1Database, orgId: string) =>
  first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);

/** The org's name for a mail to its admins: none for a developer org. */
export const mailableOrgName = (db: D1Database, orgId: string) =>
  first<{ name: string }>(
    db,
    `SELECT name FROM orgs WHERE id = ? AND ${notPreviewOnlySql('orgs.id')}`,
    [orgId],
  );

export const pinOnlyLockoutStatement = (db: D1Database, orgId: string, now: number) =>
  writeSystemValueStmt(db, LOCKOUT_KEY(orgId), { at: now }, now);

/** Days of the last 7 (since the last lockout) on which the org's daily budget ran out. */
export const spentDays = (db: D1Database, orgId: string, now: number) =>
  first<{ days: number }>(
    db,
    `SELECT COUNT(DISTINCT CAST(at / ? AS INTEGER)) AS days FROM audit_log
     WHERE org_id = ? AND action = 'scanner.pin_only_daily_limit'
       AND at > MAX(?, COALESCE((SELECT MAX(at) FROM audit_log WHERE org_id = ? AND action = 'scan.pin_only_off'), 0))`,
    [DAY, orgId, now - 7 * DAY, orgId],
  );

/** Where a window starts: UTC hours and days, or the org's own local day and the hours counted from it. */
export function windowStarts(now: number, zone: string | undefined) {
  if (!zone) return { hour: now - (now % HOUR), day: now - (now % DAY) };
  const day = startOfDay(localDate(now, zone), zone);
  return { hour: day + Math.floor((now - day) / HOUR) * HOUR, day };
}

/**
 * The budget, reserved before anything is hashed. A kiosk's counts by the org's local day (`zone`)
 * and also spends the org-wide kiosk day counter (`orgDay`), so many kiosks cannot multiply guesses.
 */
export function budgetStatements(
  ctx: ServiceContext,
  scopeId: string,
  caps: { hour: number; day: number },
  kiosk?: { zone: string; orgId: string; orgDayCap: number },
) {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const starts = windowStarts(now, kiosk?.zone);
  const hour = {
    key: `scan:pinonly:h:${scopeId}`,
    window: starts.hour,
    cap: caps.hour,
  };
  const day = {
    key: `scan:pinonly:d:${scopeId}`,
    window: starts.day,
    cap: caps.day,
  };
  const orgDay = kiosk && {
    key: kioskOrgDayKey(kiosk.orgId),
    window: starts.day,
    cap: kiosk.orgDayCap,
  };
  const under = (c: { key: string; window: number; cap: number }) => ({
    sql: 'COALESCE((SELECT count FROM counters WHERE key=? AND window_start=?),0) < ?',
    params: [c.key, c.window, c.cap],
  });
  const held = (c: { key: string; window: number }) => ({
    sql: 'EXISTS (SELECT 1 FROM counters WHERE key=? AND window_start=? AND count>0)',
    params: [c.key, c.window],
  });
  const slots = { hour, day, ...(orgDay ? { org: orgDay } : {}) };
  return {
    hour,
    day,
    orgDay,
    // Each counter moves only while it is under its own cap, so neither can pass it however many
    // attempts race; a refusal on one releases the slot the others took (`release`).
    reserve: Object.values(slots).map((c) => bumpIfStmt(db, c.key, c.window, under(c))),
    refund: () =>
      Object.values(slots)
        .reverse()
        .map((c) => bumpIfStmt(db, c.key, c.window, held(c), -1)),
    release: (which: 'hour' | 'day' | 'org') => {
      const c = which === 'org' ? orgDay : slots[which];
      return c ? [bumpIfStmt(db, c.key, c.window, held(c), -1)] : [];
    },
  };
}

type Slot = { key: string; window: number; cap: number };

/** Takes a slot of a counter only while it is under its cap. */
export const reserveSlot = (db: D1Database, c: Slot) =>
  bumpIfStmt(db, c.key, c.window, {
    sql: 'COALESCE((SELECT count FROM counters WHERE key=? AND window_start=?),0) < ?',
    params: [c.key, c.window, c.cap],
  });

/** Gives a slot back, never below zero. */
export const refundSlot = (db: D1Database, c: Slot) =>
  bumpIfStmt(
    db,
    c.key,
    c.window,
    {
      sql: 'EXISTS (SELECT 1 FROM counters WHERE key=? AND window_start=? AND count>0)',
      params: [c.key, c.window],
    },
    -1,
  );

/** A slot's count in its window, read without taking anything. */
export const slotCount = (db: D1Database, c: Slot) =>
  stmt(db, 'SELECT count FROM counters WHERE key=? AND window_start=?', [c.key, c.window]);
