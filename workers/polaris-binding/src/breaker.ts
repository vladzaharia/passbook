import { writeFreeze } from './freeze.ts';
import { alert, type Meta, noteCall } from './ledger.ts';
import { IdpError } from './types.ts';

/** One run (`ref`: a drain or reconcile run) may remove this many roles and disable this many accounts. */
export const MAX_REMOVALS = 25;
export const MAX_DISABLES = 5;
export const MAX_DELETES = 1;
/** One run changes platform admin membership once. */
export const MAX_ADMIN_CHANGES = 1;
const WINDOW = 600_000;
const HOUR = 3_600_000;
type Use = { removals: number; disables: number; deletes: number; admins: number };
type Limits = Use;
/** All runs together, per 10-minute window: a new `ref` per run does not buy a new per-run budget. */
const BURST: Limits = {
  removals: 2 * MAX_REMOVALS,
  disables: 2 * MAX_DISABLES,
  deletes: 20 * MAX_DELETES,
  // The count within a window that trips the admin breaker: the third change, not the fourth.
  admins: 3,
};
/**
 * Per hour on the same shared rows, so a steady drip just under the burst cap still trips: the fixed 10-minute
 * windows bound rate only over one window. Removals and disables allow 4 bursts' worth of an hour's six windows.
 * Group deletes are only empty groups the binding made, one per call; normal cleanup (an agency off-boarding
 * several groups) deletes dozens, so their caps sit far above that (20 per window, 60 per hour) and refuse
 * rather than freeze: an empty-group delete is not the account-stripping the freeze guards against.
 */
const HOURLY: Limits = {
  removals: 4 * MAX_REMOVALS,
  disables: 4 * MAX_DISABLES,
  deletes: 60 * MAX_DELETES,
  admins: 100_000,
};
const KEEP = 24 * HOUR;

/** The shared caps: owner settings, defaulting to the numbers above. */
export interface SharedCaps {
  burst: Limits;
  hourly: Limits;
}
export const DEFAULT_CAPS: SharedCaps = { burst: BURST, hourly: HOURLY };

const CAP_VARS = [
  ['burst', 'removals', 'BREAKER_BURST_REMOVALS'],
  ['burst', 'disables', 'BREAKER_BURST_DISABLES'],
  ['burst', 'deletes', 'BREAKER_BURST_DELETES'],
  ['burst', 'admins', 'BREAKER_BURST_ADMIN_CHANGES'],
  ['hourly', 'removals', 'BREAKER_HOURLY_REMOVALS'],
  ['hourly', 'disables', 'BREAKER_HOURLY_DISABLES'],
  ['hourly', 'deletes', 'BREAKER_HOURLY_DELETES'],
] as const;

/** Unset keeps the default. A value that is not a whole number from 1 to 100000 is unsafe config, never "no limit". */
export function parseCaps(env: Record<string, unknown>, reasons: Set<string>): SharedCaps {
  const caps: SharedCaps = { burst: { ...BURST }, hourly: { ...HOURLY } };
  for (const [tier, kind, name] of CAP_VARS) {
    const raw = env[name];
    if (raw === undefined) continue;
    const n = typeof raw === 'string' && /^[0-9]{1,6}$/.test(raw.trim()) ? Number(raw) : Number.NaN;
    if (!Number.isInteger(n) || n < 1 || n > 100_000) reasons.add('env_breaker');
    else caps[tier][kind] = n;
  }
  return caps;
}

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
      `UPDATE idp_breaker SET removals = removals + ?2, disables = disables + ?3, deletes = deletes + ?4, admin_changes = admin_changes + ?8
       WHERE ref = ?1 AND removals + ?2 <= ?5 AND disables + ?3 <= ?6 AND deletes + ?4 <= ?7 AND admin_changes + ?8 <= ?9`,
    )
    .bind(
      key,
      use.removals,
      use.disables,
      use.deletes,
      max.removals,
      max.disables,
      max.deletes,
      use.admins,
      max.admins,
    )
    .run();
  return res.meta.changes === 1;
}

/** Gives back what `take` claimed when a later check refused the call. */
async function give(db: D1Database, key: string, use: Use): Promise<void> {
  await db
    .prepare(
      'UPDATE idp_breaker SET removals = removals - ?2, disables = disables - ?3, deletes = deletes - ?4, admin_changes = admin_changes - ?5 WHERE ref = ?1',
    )
    .bind(key, use.removals, use.disables, use.deletes, use.admins)
    .run();
}

/**
 * Claims removals, disables and deletes for a run before they are sent, in one conditional update. The shared
 * budget (10 minutes, then an hour, all runs together) is checked first and refunded when the per-run limit then
 * refuses, so a run that stops does not use up the shared budget twice. Past the per-run limit the run stops with
 * `IDP_BREAKER`. Past a shared limit many runs together are stripping accounts, so the binding is frozen too: only
 * the owner thaws it (not in a dry run, which refuses and alerts only). A call that only deletes groups is refused without a freeze.
 */
export async function claim(
  db: D1Database,
  meta: Meta,
  use: { removals?: number; disables?: number; deletes?: number; admins?: number },
  at: number,
  opts: { caps: SharedCaps; dry: boolean },
): Promise<void> {
  const u: Use = {
    removals: use.removals ?? 0,
    disables: use.disables ?? 0,
    deletes: use.deletes ?? 0,
    admins: use.admins ?? 0,
  };
  if (u.removals === 0 && u.disables === 0 && u.deletes === 0 && u.admins === 0) return;
  const window = Math.floor(at / WINDOW);
  // `ref` is mandatory at the RPC edge; a missing one (defense in depth) still gets a budget per method and window.
  const key = meta.ref ?? `window:${meta.method}:${window}`;
  const perRun = {
    removals: MAX_REMOVALS,
    disables: MAX_DISABLES,
    deletes: MAX_DELETES,
    admins: MAX_ADMIN_CHANGES,
  };
  // The admin cap is the count that trips, so one fewer is allowed.
  const tripAt = (l: Limits): Limits => ({ ...l, admins: l.admins - 1 });
  const shared: [string, Limits][] = [
    [`all:${window}`, tripAt(opts.caps.burst)],
    [`all:h:${Math.floor(at / HOUR)}`, tripAt(opts.caps.hourly)],
  ];
  const taken: string[] = [];
  const refund = async () => {
    for (const k of taken) await give(db, k, u);
  };
  await db
    .prepare("DELETE FROM idp_breaker WHERE ref GLOB 'all:*' AND at < ?")
    .bind(at - KEEP)
    .run();
  for (const [k, max] of shared) {
    if (await take(db, k, u, max, at)) {
      taken.push(k);
      continue;
    }
    await refund();
    if (u.admins > 0) {
      if (!opts.dry) await writeFreeze(db, 'breaker_admin', meta.actor ?? 'system:binding', at);
      return trip(db, meta, at, 'frozen', opts.dry);
    }
    if (u.removals === 0 && u.disables === 0) return trip(db, meta, at, 'shared');
    // A dry run counts and alerts but never freezes.
    if (!opts.dry) await writeFreeze(db, 'breaker_global', meta.actor ?? 'system:binding', at);
    return trip(db, meta, at, 'frozen', opts.dry);
  }
  if (!(await take(db, key, u, perRun, at))) {
    await refund();
    return trip(db, meta, at, 'run');
  }
}

async function trip(
  db: D1Database,
  meta: Meta,
  at: number,
  scope: 'run' | 'shared' | 'frozen',
  dry = false,
): Promise<never> {
  await noteCall(db, 'breaker', meta, at, 'IDP_BREAKER');
  alert('error', 'binding.breaker', {
    method: meta.method,
    ref: meta.ref,
    global: scope === 'frozen',
  });
  throw new IdpError(
    'IDP_BREAKER',
    scope === 'frozen'
      ? dry
        ? 'Too many changes across runs; a live run would pause changes.'
        : 'Too many changes across runs; changes are paused.'
      : scope === 'shared'
        ? 'Too many deletes across runs; try again later.'
        : 'This run reached its limit of changes.',
  );
}
