import { bump } from '../../platform/counters.ts';
import type { ConnectionRow } from './repo.ts';

export const MINUTE_MS = 60_000;
export const windowOf = (now: number): number => Math.floor(now / MINUTE_MS) * MINUTE_MS;

/** Per tick: keys known to be spent, so later ops of the same connection or provider skip the counters. */
export type Budget = Map<string, boolean>;

interface Limits {
  type: string;
  rateClass?: string | undefined;
  defaults: { requestsPerMinute: number };
}

const classKey = (def: Limits) => `cx:${def.rateClass ?? def.type}`;

/**
 * Takes one request from the connection's own limit (`cx:conn:{id}`, the user-set value) and then
 * from the provider's shared one (`cx:{rateClass}`, always the connector definition's). Returns the
 * spent one, or null when the op may be sent.
 */
export async function takeBudget(
  db: D1Database,
  budget: Budget,
  conn: Pick<ConnectionRow, 'id' | 'requestsPerMinute'>,
  def: Limits,
  now: number,
): Promise<'connection' | 'provider' | null> {
  const own = `cx:conn:${conn.id}`;
  const shared = classKey(def);
  if (budget.get(own) === false) return 'connection';
  if (budget.get(shared) === false) return 'provider';
  const window = windowOf(now);
  const cap = conn.requestsPerMinute ?? def.defaults.requestsPerMinute;
  if ((await bump(db, own, window, 1)) > cap) {
    budget.set(own, false);
    return 'connection';
  }
  if ((await bump(db, shared, window, 1)) > def.defaults.requestsPerMinute) {
    budget.set(shared, false);
    return 'provider';
  }
  return null;
}

/** The provider answered RATE_LIMITED: nothing else is sent to it until the window turns. */
export async function closeProvider(
  db: D1Database,
  budget: Budget,
  def: Limits,
  now: number,
): Promise<void> {
  budget.set(classKey(def), false);
  await bump(db, classKey(def), windowOf(now), def.defaults.requestsPerMinute + 1);
}
