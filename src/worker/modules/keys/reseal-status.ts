import { readSystemValue } from '../settings/repo.ts';
import {
  RESEAL_CURSOR,
  RESEAL_DONE,
  type ResealCursor,
  type ResealDone,
  resealRequest,
} from './reseal.ts';

export interface ResealStatus {
  /** idle: none asked for; waiting: KEK_RESEAL is above the newest KEK; running; done. */
  resealState: 'idle' | 'waiting' | 'running' | 'done';
  resealRequest: number | null;
  resealResealed: number | null;
  /** While running, an estimate from the count at the start; when done, rows still under an older KEK. */
  resealRemaining: number | null;
  resealFailed: number | null;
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
  const request = resealRequest(env);
  const none = {
    resealRequest: request,
    resealResealed: null,
    resealRemaining: null,
    resealFailed: null,
    resealKek: null,
    resealFinishedAt: null,
  };
  if (request === null) return { resealState: 'idle', ...none };
  const done = (await readSystemValue(db, RESEAL_DONE)) as Partial<ResealDone> | null;
  if (done?.request === request) {
    const remaining = Object.values(done.remaining ?? {}).reduce((a, n) => a + Number(n), 0);
    return {
      resealState: 'done',
      resealRequest: request,
      resealResealed: Number(done.resealed ?? 0),
      resealRemaining: remaining,
      resealFailed: Number(done.failed ?? 0),
      resealKek: Number(done.kekVersion ?? 0),
      resealFinishedAt: Number(done.at ?? 0),
    };
  }
  if (current < request) return { resealState: 'waiting', ...none };
  const cursor = (await readSystemValue(db, RESEAL_CURSOR)) as Partial<ResealCursor> | null;
  if (cursor?.request !== request) return { resealState: 'running', ...none };
  const resealed = Number(cursor.resealed ?? 0);
  const failed = Number(cursor.failed ?? 0);
  return {
    resealState: 'running',
    resealRequest: request,
    resealResealed: resealed,
    resealRemaining: Math.max(0, Number(cursor.total ?? 0) - resealed - failed),
    resealFailed: failed,
    resealKek: null,
    resealFinishedAt: null,
  };
}
