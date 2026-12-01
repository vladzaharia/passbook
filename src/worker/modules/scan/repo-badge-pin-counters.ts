import { bump, read } from '../../platform/counters.ts';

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
