/** keys.reseal state: the request `KEK_RESEAL` asks for, the cursor of a run, and the finished record. */
export const RESEAL_CURSOR = 'keys.resealCursor';
export const RESEAL_DONE = 'keys.resealDone';
/** Write errors on one page before its rows are counted failed and the sweep moves on; Status degrades. */
export const MAX_ERRORS = 5;

export interface ResealAsk {
  /** The whole value: `2`, or `2:b` for another sweep under the same KEK. */
  id: string;
  /** The KEK the reseal waits for. */
  version: number;
}

const REQUEST = /^([1-9]\d{0,5})(?::([a-z0-9]{1,16}))?$/;

/** `<version>` or `<version>:<tag>` (tag a-z, 0-9, up to 16); null when unset, 'invalid' for anything else. */
export function resealRequest(env: object): ResealAsk | 'invalid' | null {
  const raw = (env as { KEK_RESEAL?: unknown }).KEK_RESEAL;
  if (raw === undefined || raw === null || raw === '') return null;
  const match =
    typeof raw === 'string' || typeof raw === 'number' ? REQUEST.exec(String(raw)) : null;
  if (match === null) return 'invalid';
  return { id: match[0], version: Number(match[1]) };
}

export interface ResealCursor {
  request: string;
  startedAt: number;
  /** Index into ENVELOPE_TABLES. */
  table: number;
  after: string | null;
  /** Sealed rows when the request started: the base of the remaining estimate. */
  total: number;
  resealed: number;
  failed: number;
  raced: number;
  /** Runs in a row that ended in an error; reset by a clean run. */
  errors: number;
  /** The row the last page stopped at after losing a race, and how often it has. */
  retry: { pk: string; n: number } | null;
}

export interface ResealDone {
  request: string;
  startedAt: number;
  at: number;
  resealed: number;
  failed: number;
  raced: number;
  /** The KEK every resealed envelope is under. */
  kekVersion: number;
  /**
   * Rows still under each older KEK version when the sweep ended (failed rows, late writes). A row
   * written under the newest KEK with a data key made before the reseal is not counted: sweep again.
   */
  remaining: Record<string, number>;
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback);

export function parseCursor(value: unknown, request: string, tables: number): ResealCursor | null {
  const v = (value ?? {}) as Partial<ResealCursor>;
  if (v.request !== request) return null;
  return {
    request,
    startedAt: num(v.startedAt),
    table: Math.min(num(v.table), tables),
    after: typeof v.after === 'string' ? v.after : null,
    total: num(v.total),
    resealed: num(v.resealed),
    failed: num(v.failed),
    raced: num(v.raced),
    errors: num(v.errors),
    retry: v.retry && typeof v.retry.pk === 'string' ? { pk: v.retry.pk, n: num(v.retry.n) } : null,
  };
}
