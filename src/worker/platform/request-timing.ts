import type { Context } from 'hono';
import type { Clock } from './clock.ts';
import type { AppBindings } from './context.ts';
import type { AppEnv } from './env.ts';

/** Routes whose speed the door feels: a scan or a lookup. Only these pay for the D1 wrapper. */
const TIMED = new Set(['/api/v1/scan/actions', '/api/v1/scan/lookup']);

export const isTimedRoute = (method: string, path: string): boolean =>
  method === 'POST' && TIMED.has(path);

export interface RequestTiming {
  /** The guard is done and the handler starts, for this org. */
  mark(orgId: string): void;
  /** How the scan guard's cache served this request: `hit` or `miss`. */
  cache(state: 'hit' | 'miss'): void;
  /** Env whose `DB` counts round trips (a batch is one). */
  wrapEnv(env: AppEnv): AppEnv;
  /** `Server-Timing` value and the numbers the `scan.timing` event carries. */
  finish(): {
    /** Empty until the guard has passed: unauthenticated requests get no header. */
    header: string;
    orgId?: string;
    guardMs: number;
    actMs: number;
    totalMs: number;
    trips: number;
    cache?: 'hit' | 'miss';
  };
}

const TERMINAL = new Set(['first', 'all', 'run', 'raw']);

function countingDb(real: D1Database, hit: () => void): D1Database {
  const reals = new WeakMap<object, D1PreparedStatement>();
  const wrap = (st: D1PreparedStatement): D1PreparedStatement => {
    const proxy: D1PreparedStatement = new Proxy(st, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === 'bind') return (...args: unknown[]) => wrap(target.bind(...args));
        if (typeof prop === 'string' && TERMINAL.has(prop))
          return (...args: unknown[]) => {
            hit();
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    reals.set(proxy, st);
    return proxy;
  };
  return new Proxy(real, {
    get(target, prop) {
      if (prop === 'prepare') return (sql: string) => wrap(target.prepare(sql));
      if (prop === 'batch')
        return (statements: D1PreparedStatement[]) => {
          hit();
          return target.batch(statements.map((s) => reals.get(s) ?? s));
        };
      if (prop === 'exec')
        return (sql: string) => {
          hit();
          return target.exec(sql);
        };
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export function startTiming(clock: Clock): RequestTiming {
  const t0 = clock.now();
  let trips = 0;
  let guardAt: number | null = null;
  let orgId: string | undefined;
  let cache: 'hit' | 'miss' | undefined;
  return {
    cache: (state) => {
      cache = state;
    },
    mark: (org) => {
      guardAt ??= clock.now();
      orgId = org;
    },
    wrapEnv: (env) => ({ ...env, DB: countingDb(env.DB, () => void trips++) }),
    finish() {
      const end = clock.now();
      const totalMs = end - t0;
      const guardMs = (guardAt ?? end) - t0;
      const actMs = totalMs - guardMs;
      // Numbers only: no tenant, pass or scanner data can ride in this header.
      const header =
        guardAt === null
          ? ''
          : `guard;dur=${guardMs}, act;dur=${actMs}, total;dur=${totalMs}, db;desc="trips ${trips}"${cache ? `, cache;desc="${cache}"` : ''}`;
      return {
        header,
        ...(orgId ? { orgId } : {}),
        guardMs,
        actMs,
        totalMs,
        trips,
        ...(cache ? { cache } : {}),
      };
    },
  };
}

/** Marks the end of the guard; a no-op on routes that are not timed. */
export function markGuardDone(c: Context<AppBindings>, orgId: string): void {
  c.var.timing?.mark(orgId);
}
