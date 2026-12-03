import { writeFreeze } from './freeze.ts';
import { alert, type Meta, noteCall } from './ledger.ts';
import { IdpError } from './types.ts';

/** One run (`ref`: a drain or reconcile run) may remove this many roles and disable this many accounts. */
export const MAX_REMOVALS = 25;
export const MAX_DISABLES = 5;
export const MAX_DELETES = 1;
const WINDOW = 600_000;
/** All runs together, per 10-minute window: a new `ref` per run does not buy a new per-run budget. */
const GLOBAL = { removals: 2 * MAX_REMOVALS, disables: 2 * MAX_DISABLES, deletes: 2 * MAX_DELETES };

type Use = { removals: number; disables: number; deletes: number };
type Limits = Use;

/** One conditional update: the counters move only while every one stays within its limit. */
async function take(
  db: D1Database,
  key: string,
  use: Use,
  max: Limits,
  at: number,
): Promise<boolean> {
  await db
    .prepare('INSERT OR IGNORE INTO idp_breaker (ref, removals, disables, at) VALUES (?, 0, 0, ?)')
    .bind(key, at)
    .run();
  const res = await db
    .prepare(
      `UPDATE idp_breaker SET removals = removals + ?2, disables = disables + ?3, deletes = deletes + ?4
       WHERE ref = ?1 AND removals + ?2 <= ?5 AND disables + ?3 <= ?6 AND deletes + ?4 <= ?7`,
    )
    .bind(key, use.removals, use.disables, use.deletes, max.removals, max.disables, max.deletes)
    .run();
  return res.meta.changes === 1;
}

/**
 * Claims removals and disables for a run before they are sent, in one conditional update, and again against a
 * budget shared by every run in the window. Past the per-run limit the run stops with `IDP_BREAKER`. Past the
 * shared limit many runs together are stripping accounts, so the binding is frozen too: only the owner thaws it.
 */
export async function claim(
  db: D1Database,
  meta: Meta,
  use: { removals?: number; disables?: number; deletes?: number },
  at: number,
): Promise<void> {
  const u: Use = {
    removals: use.removals ?? 0,
    disables: use.disables ?? 0,
    deletes: use.deletes ?? 0,
  };
  if (u.removals === 0 && u.disables === 0 && u.deletes === 0) return;
  const window = Math.floor(at / WINDOW);
  // `ref` is mandatory at the RPC edge; a missing one (defense in depth) still gets a budget per method and window.
  const key = meta.ref ?? `window:${meta.method}:${window}`;
  const perRun = { removals: MAX_REMOVALS, disables: MAX_DISABLES, deletes: MAX_DELETES };
  if (!(await take(db, key, u, perRun, at))) return trip(db, meta, at, false);
  if (!(await take(db, `all:${window}`, u, GLOBAL, at))) {
    await writeFreeze(db, 'breaker_global', meta.actor ?? 'system:binding', at);
    return trip(db, meta, at, true);
  }
}

async function trip(db: D1Database, meta: Meta, at: number, global: boolean): Promise<never> {
  await noteCall(db, 'breaker', meta, at, 'IDP_BREAKER');
  alert('error', 'binding.breaker', { method: meta.method, ref: meta.ref, global });
  throw new IdpError(
    'IDP_BREAKER',
    global
      ? 'Too many changes across runs; changes are paused.'
      : 'This run reached its limit of changes.',
  );
}
