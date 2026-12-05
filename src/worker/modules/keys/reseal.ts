/**
 * Cron keys.reseal: the compromise path of a KEK rotation (D19b-03, docs/runbooks/kek-compromise.md).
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
 * `n`. A request is done once; `KEK_RESEAL=<n>:<tag>` (say `2:b`) asks for another sweep under the same KEK. Bounded work per minute, a cursor
 * per table, a compare-and-set per row: a row written in between is read again, never overwritten.
 */
import { loadKekRing } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import {
  claimResealCursor,
  countSealed,
  type Reseal,
  resealRows,
  selectReseal,
  selectSignatures,
} from './repo-reseal.ts';
import {
  type CaptureReseal,
  resealCaptures,
  selectResealCaptures,
} from './repo-rewrap-captures.ts';
import { countOlderEnvelopes } from './repo-rewrap-older.ts';
import { planReseal, planResealCaptures, type Step, writePage } from './reseal-plan.ts';
import {
  MAX_ERRORS,
  parseCursor,
  RESEAL_CURSOR,
  RESEAL_DONE,
  type ResealCursor,
  type ResealDone,
  resealRequest,
} from './reseal-request.ts';
import {
  planSignatureReseal,
  resealSignatures,
  type SignatureReseal,
} from './reseal-signatures.ts';
import { ENVELOPE_TABLES, PLACES, type PlaceTable, R2_BACKED } from './rewrap-tables.ts';

/** Per run: reads and write batches (the minute hooks share one invocation's queries). */
export const READ_BUDGET = 2;
export const WRITE_BUDGET = 2;
export const PAGE = 25;
/** Captured emails are read whole. */
export const CAPTURE_PAGE = 10;
/** A row that keeps changing under the sweep is counted failed after this many lost races. */
export const MAX_RACES = 5;
const ID_LOG_CAP = 20;

async function remainingByVersion(db: D1Database, current: number) {
  const total: Record<string, number> = {};
  for (const table of ENVELOPE_TABLES)
    for (const { v, n } of await countOlderEnvelopes(db, table as PlaceTable, current))
      total[String(v)] = (total[String(v)] ?? 0) + n;
  return total;
}

/** Minute: one bounded slice of the requested reseal. */
export async function resealEnvelopes(ctx: ServiceContext): Promise<void> {
  const ask = resealRequest(ctx.env);
  if (ask === null) return;
  if (ask === 'invalid') {
    ctx.log.error('keys.reseal', { code: 'KEK_RESEAL_INVALID' });
    return;
  }
  const request = ask.id;
  const ring = await loadKekRing(ctx.env);
  // Waiting: the KEK the reseal is for is not deployed yet.
  if (ring.current < ask.version) return;
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const done = (await readSystemValue(db, RESEAL_DONE)) as Partial<ResealDone> | null;
  if (done?.request === request) return;
  let cursor = parseCursor(
    await readSystemValue(db, RESEAL_CURSOR),
    request,
    ENVELOPE_TABLES.length,
  );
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
      errors: 0,
      retry: null,
    };
    // An overlapping run that claimed it first records the start; this one leaves the minute to it.
    if (!(await claimResealCursor(db, RESEAL_CURSOR, cursor, now))) return;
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
      let steps: Step<Reseal | CaptureReseal | SignatureReseal>[];
      let write: (b: (Reseal | CaptureReseal | SignatureReseal)[]) => Promise<Set<string>>;
      if (place && R2_BACKED.includes(place.table)) {
        const read = await selectSignatures(db, cursor.after, limit);
        rows = read;
        steps = await planSignatureReseal(ctx, ring, read);
        write = (b) => resealSignatures(ctx, b as SignatureReseal[]);
      } else if (place === undefined) {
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
      const { won, broken } = await writePage(write, sent, cursor.errors + 1 >= MAX_ERRORS);
      if (sent.length > 0) writes++;
      // Walk the page in key order; stop at the first row that lost its race, to read it again.
      let after = cursor.after;
      let stopped = false;
      const ids: string[] = [];
      for (const step of steps) {
        const error = broken.get(step.pk);
        if (step.write === null && !step.moved) {
          run.failed++;
          ids.push(step.pk);
        } else if (error !== undefined) {
          run.failed++;
          ctx.log.error('keys.reseal', {
            code: 'KEK_RESEAL_WRITE_FAILED',
            table: name,
            id: step.pk,
            kind: classifyD1Error(error, { triggers: true })?.kind ?? 'unknown',
          });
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
    // After MAX_ERRORS runs in a row its rows are written one by one and the ones that fail are skipped.
    cursor.errors++;
    await saveCursor(ctx, cursor, run, now);
    return;
  }
  cursor.errors = 0;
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
