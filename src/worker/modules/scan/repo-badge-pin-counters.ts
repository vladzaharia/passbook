import { bump, bumpIfStmt, read } from '../../platform/counters.ts';

/**
 * Wrong personal badge PINs (design D16). Their own `scan:bpin:*` keys: a flood of name+PIN misses
 * (`scan:pin:*`) cannot lock a badge path, and the reverse. Counts only; the caller decides when to
 * refuse, so a miss is recorded before the answer is known to be final.
 */
const MINUTE = 60_000;
export const BADGE_PIN_MISSES_PER_DEVICE = 5;
export const BADGE_PIN_DEVICE_WINDOW_MS = 5 * MINUTE;
export const BADGE_PIN_MISSES_PER_PERSON = 20;
export const BADGE_PIN_PERSON_WINDOW_MS = 60 * MINUTE;

const windowOf = (now: number, size: number) => now - (now % size);

export interface BadgePinSubject {
  orgId: string;
  scannerId: string;
  staffId: string;
}

/** Per person per device, in a 5-minute window. */
export const badgePinDeviceKey = (s: BadgePinSubject) =>
  `scan:bpin:${s.orgId}:${s.scannerId}:${s.staffId}`;
/** Per person across every device, in a 1-hour window. */
export const badgePinPersonKey = (s: Pick<BadgePinSubject, 'orgId' | 'staffId'>) =>
  `scan:bpin-person:${s.orgId}:${s.staffId}`;

export interface BadgePinMisses {
  device: number;
  person: number;
  /** Ms until the nearer-ending exhausted window reopens; 0 when neither is exhausted. */
  retryAfterMs: number;
}

const verdict = (device: number, person: number, now: number): BadgePinMisses => {
  const waits: number[] = [];
  if (device >= BADGE_PIN_MISSES_PER_DEVICE)
    waits.push(windowOf(now, BADGE_PIN_DEVICE_WINDOW_MS) + BADGE_PIN_DEVICE_WINDOW_MS - now);
  if (person >= BADGE_PIN_MISSES_PER_PERSON)
    waits.push(windowOf(now, BADGE_PIN_PERSON_WINDOW_MS) + BADGE_PIN_PERSON_WINDOW_MS - now);
  return { device, person, retryAfterMs: waits.length > 0 ? Math.max(...waits) : 0 };
};

/** The current misses, without counting one. */
export async function badgePinMisses(
  db: D1Database,
  subject: BadgePinSubject,
  now: number,
): Promise<BadgePinMisses> {
  const [device, person] = await Promise.all([
    read(db, badgePinDeviceKey(subject), windowOf(now, BADGE_PIN_DEVICE_WINDOW_MS)),
    read(db, badgePinPersonKey(subject), windowOf(now, BADGE_PIN_PERSON_WINDOW_MS)),
  ]);
  return verdict(device, person, now);
}

/** Counts one wrong PIN on both counters and returns the new totals. */
export async function recordBadgePinMiss(
  db: D1Database,
  subject: BadgePinSubject,
  now: number,
): Promise<BadgePinMisses> {
  const device = await bump(
    db,
    badgePinDeviceKey(subject),
    windowOf(now, BADGE_PIN_DEVICE_WINDOW_MS),
  );
  const person = await bump(
    db,
    badgePinPersonKey(subject),
    windowOf(now, BADGE_PIN_PERSON_WINDOW_MS),
  );
  return verdict(device, person, now);
}

export interface BadgePinReservation extends BadgePinMisses {
  /** False when either cap was already reached: nothing was counted and the PIN must not be checked. */
  reserved: boolean;
}

/**
 * Takes one attempt on both counters, or on neither, in one batch, before the PIN is checked: parallel
 * guesses cannot pass the caps because each one is counted under the cap predicate. A right PIN gives
 * its attempt back with `releaseBadgePinAttempt`.
 */
export async function reserveBadgePinAttempt(
  db: D1Database,
  subject: BadgePinSubject,
  now: number,
): Promise<BadgePinReservation> {
  const deviceKey = badgePinDeviceKey(subject);
  const personKey = badgePinPersonKey(subject);
  const deviceWindow = windowOf(now, BADGE_PIN_DEVICE_WINDOW_MS);
  const personWindow = windowOf(now, BADGE_PIN_PERSON_WINDOW_MS);
  const under = (key: string, window: number, cap: number) => ({
    sql: 'COALESCE((SELECT count FROM counters WHERE key = ? AND window_start = ?), 0) < ?',
    params: [key, window, cap],
  });
  const deviceUnder = under(deviceKey, deviceWindow, BADGE_PIN_MISSES_PER_DEVICE);
  const personUnder = under(personKey, personWindow, BADGE_PIN_MISSES_PER_PERSON);
  const bothUnder = {
    sql: `${deviceUnder.sql} AND ${personUnder.sql}`,
    params: [...deviceUnder.params, ...personUnder.params],
  };
  const personMoves = {
    sql: `${personUnder.sql} AND changes() = 1`,
    params: personUnder.params,
  };
  // The person counter moves only when the device counter just moved (changes() = 1).
  const [first, second] = await db.batch<{ count: number }>([
    bumpIfStmt(db, deviceKey, deviceWindow, bothUnder),
    bumpIfStmt(db, personKey, personWindow, personMoves),
  ]);
  const device = first?.results[0]?.count;
  const person = second?.results[0]?.count;
  if (device !== undefined && person !== undefined)
    return { reserved: true, ...verdict(device, person, now) };
  return { reserved: false, ...(await badgePinMisses(db, subject, now)) };
}

/** Gives back an attempt taken by `reserveBadgePinAttempt` (the PIN was right). Never goes below zero. */
export async function releaseBadgePinAttempt(
  db: D1Database,
  subject: BadgePinSubject,
  now: number,
): Promise<void> {
  const held = (key: string, window: number) => ({
    sql: 'EXISTS (SELECT 1 FROM counters WHERE key = ? AND window_start = ? AND count > 0)',
    params: [key, window],
  });
  const deviceWindow = windowOf(now, BADGE_PIN_DEVICE_WINDOW_MS);
  const personWindow = windowOf(now, BADGE_PIN_PERSON_WINDOW_MS);
  await db.batch([
    bumpIfStmt(
      db,
      badgePinDeviceKey(subject),
      deviceWindow,
      held(badgePinDeviceKey(subject), deviceWindow),
      -1,
    ),
    bumpIfStmt(
      db,
      badgePinPersonKey(subject),
      personWindow,
      held(badgePinPersonKey(subject), personWindow),
      -1,
    ),
  ]);
}
