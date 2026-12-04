import { writeFreeze } from './freeze.ts';
import { alert, liveStarts, type Meta, noteCall } from './ledger.ts';
import { IdpError } from './types.ts';

/** One run (`ref`: a drain or reconcile run) may remove this many roles and disable this many accounts. */
export const MAX_REMOVALS = 25;
export const MAX_DISABLES = 5;
export const MAX_DELETES = 1;
/** The adds within a sliding window that trip the admin breaker: the third, not the fourth. */
export const DEFAULT_ADMIN_BURST = 3;
const WINDOW = 600_000;
const HOUR = 3_600_000;
type Use = { removals: number; disables: number; deletes: number };
type Limits = Use;
/** All runs together, per 10-minute window: a new `ref` per run does not buy a new per-run budget. */
const BURST: Limits = {
  removals: 2 * MAX_REMOVALS,
  disables: 2 * MAX_DISABLES,
  deletes: 20 * MAX_DELETES,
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
};
const KEEP = 24 * HOUR;

/** The shared caps: owner settings, defaulting to the numbers above. */
export interface SharedCaps {
  burst: Limits;
  hourly: Limits;
  /** Platform admin adds in a sliding 10 minutes that trip `breaker_admin`. */
  adminBurst: number;
}
export const DEFAULT_CAPS: SharedCaps = {
  burst: BURST,
  hourly: HOURLY,
  adminBurst: DEFAULT_ADMIN_BURST,
};

const CAP_VARS = [
  ['burst', 'removals', 'BREAKER_BURST_REMOVALS'],
  ['burst', 'disables', 'BREAKER_BURST_DISABLES'],
  ['burst', 'deletes', 'BREAKER_BURST_DELETES'],
  ['hourly', 'removals', 'BREAKER_HOURLY_REMOVALS'],
  ['hourly', 'disables', 'BREAKER_HOURLY_DISABLES'],
  ['hourly', 'deletes', 'BREAKER_HOURLY_DELETES'],
] as const;

let warnedAdminBurst = false;

/** Unset keeps the default. A value that is not a whole number from 1 to 100000 is unsafe config, never "no limit". */
export function parseCaps(env: Record<string, unknown>, reasons: Set<string>): SharedCaps {
  const caps: SharedCaps = {
    burst: { ...BURST },
    hourly: { ...HOURLY },
    adminBurst: DEFAULT_ADMIN_BURST,
  };
  for (const [tier, kind, name] of CAP_VARS) {
    const raw = env[name];
    if (raw === undefined) continue;
    const n = typeof raw === 'string' && /^[0-9]{1,6}$/.test(raw.trim()) ? Number(raw) : Number.NaN;
    if (!Number.isInteger(n) || n < 1 || n > 100_000) reasons.add('env_breaker');
    else caps[tier][kind] = n;
  }
  // One would freeze on every add: below 2 or unparsable keeps the default, and says so.
  const raw = env.BREAKER_BURST_ADMIN_CHANGES;
  if (raw !== undefined) {
    const n = typeof raw === 'string' && /^[0-9]{1,6}$/.test(raw.trim()) ? Number(raw) : Number.NaN;
    if (Number.isInteger(n) && n >= 2 && n <= 100_000) caps.adminBurst = n;
    else if (!warnedAdminBurst) {
      // Registry parsing runs on every request: say it once per isolate.
      warnedAdminBurst = true;
      alert('warn', 'binding.config_ignored', { name: 'BREAKER_BURST_ADMIN_CHANGES' });
    }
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
      `UPDATE idp_breaker SET removals = removals + ?2, disables = disables + ?3, deletes = deletes + ?4
       WHERE ref = ?1 AND removals + ?2 <= ?5 AND disables + ?3 <= ?6 AND deletes + ?4 <= ?7`,
    )
    .bind(key, use.removals, use.disables, use.deletes, max.removals, max.disables, max.deletes)
    .run();
  return res.meta.changes === 1;
}

/** Gives back what `take` claimed when a later check refused the call. */
async function give(db: D1Database, key: string, use: Use): Promise<void> {
  await db
    .prepare(
      'UPDATE idp_breaker SET removals = removals - ?2, disables = disables - ?3, deletes = deletes - ?4 WHERE ref = ?1',
    )
    .bind(key, use.removals, use.disables, use.deletes)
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
  use: { removals?: number; disables?: number; deletes?: number },
  at: number,
  opts: { caps: SharedCaps; dry: boolean },
): Promise<() => Promise<void>> {
  const u: Use = {
    removals: use.removals ?? 0,
    disables: use.disables ?? 0,
    deletes: use.deletes ?? 0,
  };
  if (u.removals === 0 && u.disables === 0 && u.deletes === 0) return async () => {};
  const window = Math.floor(at / WINDOW);
  // `ref` is mandatory at the RPC edge; a missing one (defense in depth) still gets a budget per method and window.
  const key = meta.ref ?? `window:${meta.method}:${window}`;
  const perRun = {
    removals: MAX_REMOVALS,
    disables: MAX_DISABLES,
    deletes: MAX_DELETES,
  };
  const shared: [string, Limits][] = [
    [`all:${window}`, opts.caps.burst],
    [`all:h:${Math.floor(at / HOUR)}`, opts.caps.hourly],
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
    if (u.removals === 0 && u.disables === 0) return trip(db, meta, at, 'shared');
    // A dry run counts and alerts but never freezes.
    if (!opts.dry) await writeFreeze(db, 'breaker_global', meta.actor ?? 'system:binding', at);
    return trip(db, meta, at, 'frozen', opts.dry);
  }
  if (!(await take(db, key, u, perRun, at))) {
    await refund();
    return trip(db, meta, at, 'run');
  }
  taken.push(key);
  return refund;
}

/**
 * Admin changes, counted from live (not refunded) ledger rows. One run (`ref`) makes one change: the same subject,
 * role and direction may retry, anything else under that ref is refused. Adds also trip `breaker_admin` and freeze
 * when `adminBurst` live adds fall in a sliding 10 minutes. Removals never trip or count toward it. A dry run
 * checks without freezing, and is not counted anywhere.
 */
export async function claimAdmin(
  db: D1Database,
  meta: Meta,
  callId: string,
  add: boolean,
  at: number,
  opts: { caps: SharedCaps; dry: boolean },
): Promise<void> {
  const other = await db
    .prepare(
      `SELECT count(*) AS n FROM idp_calls WHERE phase = 'start' AND bucket IN ('admin_change', 'admin_remove')
       AND caller = ?1 AND call_id != ?2 AND NOT (target IS ?3 AND role IS ?4 AND delta IS ?5)
       AND NOT EXISTS (SELECT 1 FROM idp_calls r WHERE r.call_id = idp_calls.call_id AND r.phase = 'end' AND r.status = 'REFUNDED')`,
    )
    .bind(meta.ref, callId, meta.target, meta.role, meta.delta)
    .first<{ n: number }>();
  if ((other?.n ?? 0) > 0) return trip(db, meta, at, 'run');
  if (!add) return;
  const prior = await liveStarts(db, 'admin_change', at, WINDOW, callId);
  if (prior + 1 < opts.caps.adminBurst) return;
  if (!opts.dry) await writeFreeze(db, 'breaker_admin', meta.actor ?? 'system:binding', at);
  return trip(db, meta, at, 'frozen', opts.dry);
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
