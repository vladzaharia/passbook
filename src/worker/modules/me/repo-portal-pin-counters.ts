import { bumpIfStmt, read } from '../../platform/counters.ts';
import type { SqlValue } from '../../platform/db.ts';
import {
  BADGE_PIN_DEVICE_WINDOW_MS,
  BADGE_PIN_MISSES_PER_DEVICE,
  BADGE_PIN_MISSES_PER_PERSON,
  BADGE_PIN_PERSON_WINDOW_MS,
  badgePinDeviceKey,
  badgePinPersonKey,
} from '../scan/repo-badge-pin-counters.ts';

/**
 * Wrong PINs from the portal (design D17). A change proves the personal PIN and counts on the badge
 * keys, plus one counter that caps a user at 6 an hour. All are taken in one batch under their caps,
 * before the PIN is checked.
 */
const HOUR = 60 * 60_000;
export const PORTAL_PIN_MISSES_PER_USER = 6;
export const PORTAL_DEVICE = 'portal';

export const portalUserKey = (userId: string) => `scan:bpin-user:${userId}`;

export interface PortalPinSubject {
  orgId: string;
  staffId: string;
  userId: string;
}

interface Cap {
  key: string;
  size: number;
  cap: number;
}

const windowOf = (now: number, size: number) => now - (now % size);

function caps(s: PortalPinSubject): Cap[] {
  const user: Cap = { key: portalUserKey(s.userId), size: HOUR, cap: PORTAL_PIN_MISSES_PER_USER };
  const sub = { orgId: s.orgId, scannerId: PORTAL_DEVICE, staffId: s.staffId };
  return [
    {
      key: badgePinDeviceKey(sub),
      size: BADGE_PIN_DEVICE_WINDOW_MS,
      cap: BADGE_PIN_MISSES_PER_DEVICE,
    },
    {
      key: badgePinPersonKey(sub),
      size: BADGE_PIN_PERSON_WINDOW_MS,
      cap: BADGE_PIN_MISSES_PER_PERSON,
    },
    user,
  ];
}

const under = (c: Cap, now: number) => ({
  sql: 'COALESCE((SELECT count FROM counters WHERE key = ? AND window_start = ?), 0) < ?',
  params: [c.key, windowOf(now, c.size), c.cap] as SqlValue[],
});

export async function reservePortalPinAttempt(
  db: D1Database,
  s: PortalPinSubject,
  now: number,
): Promise<{ reserved: boolean; retryAfterMs: number }> {
  const list = caps(s);
  const all = list.map((c) => under(c, now));
  const first = { sql: all.map((a) => a.sql).join(' AND '), params: all.flatMap((a) => a.params) };
  // The first counter moves only under every cap; each later one only when the one before it just moved.
  const stmts = list.map((c, i) =>
    bumpIfStmt(
      db,
      c.key,
      windowOf(now, c.size),
      i === 0 ? first : { sql: 'changes() = 1', params: [] },
    ),
  );
  const results = await db.batch<{ count: number }>(stmts);
  if (results.every((r) => r.results[0]?.count !== undefined))
    return { reserved: true, retryAfterMs: 0 };
  const waits: number[] = [];
  for (const c of list) {
    const w = windowOf(now, c.size);
    if ((await read(db, c.key, w)) >= c.cap) waits.push(w + c.size - now);
  }
  return { reserved: false, retryAfterMs: waits.length > 0 ? Math.max(...waits) : 60_000 };
}

/** Gives back an attempt (the PIN was right) on the device and staff counters. The per-user count is never released. Never goes below zero. */
export async function releasePortalPinAttempt(
  db: D1Database,
  s: PortalPinSubject,
  now: number,
): Promise<void> {
  await db.batch(
    caps(s)
      .filter((c) => c.key !== portalUserKey(s.userId))
      .map((c) => {
        const w = windowOf(now, c.size);
        return bumpIfStmt(
          db,
          c.key,
          w,
          {
            sql: 'EXISTS (SELECT 1 FROM counters WHERE key = ? AND window_start = ? AND count > 0)',
            params: [c.key, w],
          },
          -1,
        );
      }),
  );
}
