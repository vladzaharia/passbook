import { bumpIfStmt, read } from '../../platform/counters.ts';
import type { SqlValue } from '../../platform/db.ts';
import { PORTAL_PIN_MISSES_PER_USER, portalUserKey } from './repo-portal-pin-counters.ts';

/**
 * Attempts at a first PIN set by setup code (onboarding design section 4). Each attempt takes one
 * count on the code (5 per code, the row is dated by the code's expiry) and one on the user (6 an hour).
 * Both move in one batch or neither does. A right code gives the code's count back; the user's never.
 */
export const SETUP_CODE_MISSES_PER_CODE = 5;
const HOUR = 60 * 60_000;

export const setupAttemptKey = (orgId: string, badgeId: string, issuedAt: number) =>
  `scan:bsetup:${orgId}:${badgeId}:${issuedAt}`;

export interface SetupAttempt {
  orgId: string;
  badgeId: string;
  userId: string;
  /** When the code was issued (0 when the link has none). */
  issuedAt: number;
  /** The code's expiry (0 when none). It dates the counter row, so the daily prune keeps it until the code is dead. */
  expiresAt: number;
}

const userWindow = (now: number) => now - (now % HOUR);

export async function reserveSetupAttempt(
  db: D1Database,
  a: SetupAttempt,
  now: number,
): Promise<{ reserved: true } | { reserved: false; retryAfterMs: number; codeSpent: boolean }> {
  const codeKey = setupAttemptKey(a.orgId, a.badgeId, a.issuedAt);
  const userKey = portalUserKey(a.userId);
  const uw = userWindow(now);
  const under = (key: string, w: number, cap: number) => ({
    sql: 'COALESCE((SELECT count FROM counters WHERE key = ? AND window_start = ?), 0) < ?',
    params: [key, w, cap] as SqlValue[],
  });
  const c = under(codeKey, a.expiresAt, SETUP_CODE_MISSES_PER_CODE);
  const u = under(userKey, uw, PORTAL_PIN_MISSES_PER_USER);
  const results = await db.batch<{ count: number }>([
    bumpIfStmt(db, codeKey, a.expiresAt, {
      sql: `${c.sql} AND ${u.sql}`,
      params: [...c.params, ...u.params],
    }),
    bumpIfStmt(db, userKey, uw, { sql: 'changes() = 1', params: [] }),
  ]);
  if (results.every((r) => r.results[0]?.count !== undefined)) return { reserved: true };
  const codeSpent = (await read(db, codeKey, a.expiresAt)) >= SETUP_CODE_MISSES_PER_CODE;
  const userSpent = (await read(db, userKey, uw)) >= PORTAL_PIN_MISSES_PER_USER;
  return { reserved: false, retryAfterMs: userSpent ? uw + HOUR - now : 0, codeSpent };
}

/** Gives back the code's count after a right code. The user's count stays. */
export async function releaseSetupAttempt(db: D1Database, a: SetupAttempt): Promise<void> {
  const key = setupAttemptKey(a.orgId, a.badgeId, a.issuedAt);
  await db.batch([
    bumpIfStmt(
      db,
      key,
      a.expiresAt,
      {
        sql: 'EXISTS (SELECT 1 FROM counters WHERE key = ? AND window_start = ? AND count > 0)',
        params: [key, a.expiresAt],
      },
      -1,
    ),
  ]);
}
