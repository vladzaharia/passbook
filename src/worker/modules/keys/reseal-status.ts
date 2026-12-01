import { readSystemValue } from '../settings/repo.ts';
import {
  RESEAL_CURSOR,
  RESEAL_DONE,
  type ResealCursor,
  type ResealDone,
  resealRequest,
} from './reseal-request.ts';

/** Runs in a row ending in an error before Status degrades. */
export const RESEAL_ERRORS_DEGRADED = 2;

export interface ResealStatus {
  /** idle: none asked for; invalid: KEK_RESEAL is malformed; waiting: above the newest KEK; running; done. */
  resealState: 'idle' | 'invalid' | 'waiting' | 'running' | 'done';
  resealRequest: string | null;
  resealResealed: number | null;
  /**
   * While running, an estimate from the count at the start. When done, rows still under an older KEK;
   * a row written under the newest KEK with a data key from before the reseal is not counted.
   */
  resealRemaining: number | null;
  resealFailed: number | null;
  /** Runs in a row that ended in an error while running. */
  resealErrors: number | null;
  /** The KEK every resealed envelope is under, once done. */
  resealKek: number | null;
  resealFinishedAt: number | null;
}

/** The reseal requested by `KEK_RESEAL`, as the Status keys check reports it (counts only). */
export async function resealStatus(
  env: object,
  db: D1Database,
  current: number,
): Promise<ResealStatus> {
  const ask = resealRequest(env);
  const none = {
    resealRequest: null,
    resealResealed: null,
    resealRemaining: null,
    resealFailed: null,
    resealErrors: null,
    resealKek: null,
    resealFinishedAt: null,
  };
  if (ask === null) return { resealState: 'idle', ...none };
  if (ask === 'invalid') return { resealState: 'invalid', ...none };
  const request = ask.id;
  const done = (await readSystemValue(db, RESEAL_DONE)) as Partial<ResealDone> | null;
  if (done?.request === request) {
    const remaining = Object.values(done.remaining ?? {}).reduce((a, n) => a + Number(n), 0);
    return {
      resealState: 'done',
      resealRequest: request,
      resealResealed: Number(done.resealed ?? 0),
      resealRemaining: remaining,
      resealFailed: Number(done.failed ?? 0),
      resealErrors: null,
      resealKek: Number(done.kekVersion ?? 0),
      resealFinishedAt: Number(done.at ?? 0),
    };
  }
  if (current < ask.version) return { resealState: 'waiting', ...none, resealRequest: request };
  const cursor = (await readSystemValue(db, RESEAL_CURSOR)) as Partial<ResealCursor> | null;
  if (cursor?.request !== request)
    return { resealState: 'running', ...none, resealRequest: request };
  const resealed = Number(cursor.resealed ?? 0);
  const failed = Number(cursor.failed ?? 0);
  return {
    resealState: 'running',
    resealRequest: request,
    resealResealed: resealed,
    resealRemaining: Math.max(0, Number(cursor.total ?? 0) - resealed - failed),
    resealFailed: failed,
    resealErrors: Number(cursor.errors ?? 0),
    resealKek: null,
    resealFinishedAt: null,
  };
}
