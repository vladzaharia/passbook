/**
 * Cron keys.reseal: the compromise path of a KEK rotation (D19b-03, docs/runbooks/kek-rotation.md).
 *
 * keys.rewrap keeps every data key and only wraps it again, so whoever held the old KEK and a copy of the
 * database can still open every value in that copy, and every value written since with the same data key.
 * A reseal opens each envelope and seals the plaintext again under a fresh data key and the current KEK,
 * with the same AAD. When it is done, no ciphertext in the database opens with an old KEK or an old data key.
 *
 * What it does not do:
 * - It cannot protect a secret the attacker already read. Anything that may have been opened must be
 *   rotated at its source: API keys, APNs push keys, signing certificates, Google and Samsung service
 *   account keys, connector and webhook secrets, NFC tag keys.
 * - MAC-keyed lookups (token MACs, staff PINs, evidence MACs) are not re-keyed: their keys derive from the
 *   MAC root, which moves through MAC_KEY_VERSION and cron tokens.remac (docs/operations.md).
 * - The short-lived session envelopes of NFC tag programming (`nfc_tag_programs.sess_*`, about a minute)
 *   are not rewritten; they expire.
 * - Copies outside the database (backups, exports, logs) are not touched.
 *
 * Started by the operator: `KEK_RESEAL=<n>` reseals every envelope once the ring's newest KEK is at least
 * `n`. A request is done once; setting a higher `n` starts a new one. Bounded work per minute, a cursor
 * per table, a compare-and-set per row: a row written in between is read again, never overwritten.
 */
import { loadKekRing } from '../../platform/crypto.ts';
import { parseKekVersion } from '../../platform/mac-key-config.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { countSealed, type Reseal, resealRows, selectReseal } from './repo-reseal.ts';
import {
  type CaptureReseal,
  resealCaptures,
  selectResealCaptures,
} from './repo-rewrap-captures.ts';
import { countOlderEnvelopes } from './repo-rewrap-older.ts';
import { planReseal, planResealCaptures, type Step } from './reseal-plan.ts';
import { ENVELOPE_TABLES, PLACES, type PlaceTable } from './rewrap-tables.ts';

/** Per run: reads and write batches (the minute hooks share one invocation's queries). */
export const READ_BUDGET = 2;
export const WRITE_BUDGET = 2;
export const PAGE = 25;
/** Captured emails are read whole. */
export const CAPTURE_PAGE = 10;
/** A row that keeps changing under the sweep is counted failed after this many lost races. */
export const MAX_RACES = 5;
const ID_LOG_CAP = 20;
export const RESEAL_CURSOR = 'keys.resealCursor';
export const RESEAL_DONE = 'keys.resealDone';

export interface ResealCursor {
  request: number;
  startedAt: number;
  /** Index into ENVELOPE_TABLES. */
  table: number;
  after: string | null;
  /** Sealed rows when the request started: the base of the remaining estimate. */
  total: number;
  resealed: number;
  failed: number;
  raced: number;
  /** The row the last page stopped at after losing a race, and how often it has. */
  retry: { pk: string; n: number } | null;
}

export interface ResealDone {
  request: number;
  startedAt: number;
  at: number;
  resealed: number;
  failed: number;
  raced: number;
  /** The KEK every resealed envelope is under. */
  kekVersion: number;
  /** Rows still under each older KEK version when the sweep ended (failed rows, late writes). */
  remaining: Record<string, number>;
}

/** The requested KEK version, or null when no reseal is asked for. */
export function resealRequest(env: object): number | null {
  const raw = (env as { KEK_RESEAL?: unknown }).KEK_RESEAL;
  if (raw === undefined || raw === null || raw === '') return null;
  return parseKekVersion(raw);
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback);

function parseCursor(value: unknown, request: number): ResealCursor | null {
  const v = (value ?? {}) as Partial<ResealCursor>;
  if (v.request !== request) return null;
  return {
    request,
    startedAt: num(v.startedAt),
    table: Math.min(num(v.table), ENVELOPE_TABLES.length),
    after: typeof v.after === 'string' ? v.after : null,
    total: num(v.total),
    resealed: num(v.resealed),
    failed: num(v.failed),
    raced: num(v.raced),
    retry: v.retry && typeof v.retry.pk === 'string' ? { pk: v.retry.pk, n: num(v.retry.n) } : null,
  };
}

async function remainingByVersion(db: D1Database, current: number) {
  const total: Record<string, number> = {};
  for (const table of ENVELOPE_TABLES)
    for (const { v, n } of await countOlderEnvelopes(db, table as PlaceTable, current))
      total[String(v)] = (total[String(v)] ?? 0) + n;
  return total;
}

/** Minute: one bounded slice of the requested reseal. */
export async function resealEnvelopes(ctx: ServiceContext): Promise<void> {
  const request = resealRequest(ctx.env);
  const raw = (ctx.env as { KEK_RESEAL?: unknown }).KEK_RESEAL;
  if (request === null) {
    if (raw !== undefined && raw !== null && raw !== '')
      ctx.log.error('keys.reseal', { code: 'KEK_RESEAL_INVALID' });
    return;
  }
  const ring = await loadKekRing(ctx.env);
  // Waiting: the KEK the reseal is for is not deployed yet.
  if (ring.current < request) return;
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const done = (await readSystemValue(db, RESEAL_DONE)) as Partial<ResealDone> | null;
  if (done?.request === request) return;
  let cursor = parseCursor(await readSystemValue(db, RESEAL_CURSOR), request);
  if (cursor === null) {
    cursor = {
      request,
      startedAt: now,
      table: 0,
      after: null,
      total: await countSealed(db),
      resealed: 0,
      failed: 0,
      raced: 0,
      retry: null,
    };
    await writeSystemValue(db, RESEAL_CURSOR, cursor, now);
    await recordAudit(ctx, {
      actorType: 'system',
      action: 'keys.reseal_started',
      targetType: 'platform',
      detail: { request, kekVersion: ring.current, rows: cursor.total },
    });
    ctx.log.info('keys.reseal', { code: 'KEK_RESEAL_STARTED', request, rows: cursor.total });
  }
  const run = { resealed: 0, failed: 0, raced: 0 };
  const bad: { table: string; ids: string[] }[] = [];
  let reads = 0;
  let writes = 0;
  try {
    while (reads < READ_BUDGET && writes < WRITE_BUDGET) {
      const name = ENVELOPE_TABLES[cursor.table];
      if (name === undefined) {
        const finished: ResealDone = {
          request,
          startedAt: cursor.startedAt,
          at: now,
          resealed: cursor.resealed,
          failed: cursor.failed,
          raced: cursor.raced,
          kekVersion: ring.current,
          remaining: await remainingByVersion(db, ring.current),
        };
        await writeSystemValue(db, RESEAL_DONE, finished, now);
        await recordAudit(ctx, {
          actorType: 'system',
          action: 'keys.reseal_completed',
          targetType: 'platform',
          detail: {
            request,
            kekVersion: ring.current,
            resealed: finished.resealed,
            failed: finished.failed,
          },
        });
        ctx.log.info('keys.reseal', {
          code: 'KEK_RESEAL_DONE',
          request,
          resealed: finished.resealed,
          failed: finished.failed,
        });
        break;
      }
      const place = PLACES[cursor.table];
      const limit = place ? PAGE : CAPTURE_PAGE;
      let rows: { pk: string }[];
      let steps: Step<Reseal | CaptureReseal>[];
      let write: (b: (Reseal | CaptureReseal)[]) => Promise<Set<string>>;
      if (place === undefined) {
        const read = await selectResealCaptures(db, cursor.after, limit);
        rows = read;
        steps = await planResealCaptures(ring, read);
        write = (b) => resealCaptures(db, b as CaptureReseal[]);
      } else {
        const read = await selectReseal(db, place.table, cursor.after, limit);
        rows = read;
        steps = await planReseal(ring, place.aad, read);
        write = (b) => resealRows(db, place.table, b as Reseal[]);
      }
      reads++;
      const sent = steps.flatMap((s) => (s.write ? [s.write] : []));
      const won = sent.length > 0 ? await write(sent) : new Set<string>();
      if (sent.length > 0) writes++;
      // Walk the page in key order; stop at the first row that lost its race, to read it again.
      let after = cursor.after;
      let stopped = false;
      const ids: string[] = [];
      for (const step of steps) {
        if (step.write === null) {
          run.failed++;
          ids.push(step.pk);
        } else if (won.has(step.pk)) {
          run.resealed++;
        } else {
          run.raced++;
          const n = cursor.retry?.pk === step.pk ? cursor.retry.n + 1 : 1;
          if (n < MAX_RACES) {
            cursor.retry = { pk: step.pk, n };
            stopped = true;
            break;
          }
          run.failed++;
          ctx.log.warn('keys.reseal', { code: 'KEK_RESEAL_RACE', table: name, id: step.pk });
        }
        after = step.pk;
      }
      if (ids.length > 0) bad.push({ table: name, ids: ids.slice(0, ID_LOG_CAP) });
      cursor.after = after;
      if (!stopped) {
        cursor.retry = null;
        if (rows.length < limit) Object.assign(cursor, { table: cursor.table + 1, after: null });
      }
    }
  } catch (error) {
    ctx.log.error('keys.reseal', {
      code: 'KEK_RESEAL_FAILED',
      request,
      table: ENVELOPE_TABLES[cursor.table] ?? null,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    // The cursor still points at the page that failed: a batch is all-or-nothing, so it is read again.
    await saveCursor(ctx, cursor, run, now);
    return;
  }
  await saveCursor(ctx, cursor, run, now);
  ctx.log.info('keys.reseal', {
    code: 'KEK_RESEAL_RUN',
    request,
    table: ENVELOPE_TABLES[cursor.table] ?? null,
    ...run,
  });
  for (const b of bad)
    ctx.log.warn('keys.reseal', { code: 'KEK_RESEAL_UNREADABLE', request, ...b });
}

async function saveCursor(
  ctx: ServiceContext,
  cursor: ResealCursor,
  run: { resealed: number; failed: number; raced: number },
  now: number,
): Promise<void> {
  cursor.resealed += run.resealed;
  cursor.failed += run.failed;
  cursor.raced += run.raced;
  try {
    await writeSystemValue(ctx.env.DB, RESEAL_CURSOR, cursor, now);
  } catch (error) {
    ctx.log.error('keys.reseal', {
      code: 'KEK_RESEAL_STATE_LOST',
      request: cursor.request,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }
}
