import { connectors } from '../../connectors/registry.ts';
import type { ListWindow } from '../../connectors/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emptyTotals, type ReleaseBlockCode } from './records.ts';
import { getConnection } from './repo.ts';
import { type Failure, paceMs } from './runtime.ts';
import {
  advanceCursor,
  dueRefs,
  MAX_PAGES_PER_RUN,
  MAX_RECORDS_PER_STEP,
  startRun,
  WRITE_BUDGET_PER_INSTANCE,
} from './sync.ts';
import { runRefs } from './sync-apply.ts';
import {
  assertSyncChain,
  assertSyncWindow,
  handOff,
  MAX_HANDOFFS,
  noteCapped,
  noteListing,
  onMissingNote,
  type SyncChain,
  spent,
  stopBackfill,
} from './sync-chain.ts';
import { type StepResult, validStep } from './sync-context.ts';
import { applySlice, fetchListPage, pageScope } from './sync-page.ts';
import { dropSyncPage } from './sync-page-store.ts';
import { syncReport } from './sync-progress.ts';
import { add, guardRun, RunSupersededError, type StepLike } from './sync-run-guard.ts';
import { markGone, recordAbort } from './sync-runner-abort.ts';
import { closeSyncRun } from './sync-runner-finish.ts';
import { assertSyncAuthority, assertSyncStart } from './sync-runner-validation.ts';

export type { StepLike } from './sync-run-guard.ts';

export interface SyncRunParams {
  connectionId: string;
  orgId: string;
  generation: number;
  credentialKeysetCommitment: string;
  trigger: 'schedule' | 'webhook' | 'admin' | 'backfill';
  /** Connection_runs id and tracking row; continuation instances share the first instance's. */
  runId: string;
  instanceId: string;
  /** Set on a continuation instance: what the previous instance handed over. */
  chain?: SyncChain;
  /** Pass writes per instance before a hand-off; defaults to the production budget. */
  writeBudget?: number;
  /** The operation that shows this run (a user's Sync now); a continuation carries it on. */
  operationId?: string;
  operationAttempt?: number;
  /** A backfill's range: pulls are limited to it and the connection's cursor is not read or moved. */
  window?: ListWindow;
  /** Pages per instance before a windowed run hands off; defaults to the production cap. */
  maxPages?: number;
}

const MAX_SAMPLES = 5;

/**
 * Pages listChanges when the connector has it, otherwise fans fetchRecord over due passes in chunks
 * of maxConcurrency with a pause between chunks. Pages are applied in slices of at most
 * MAX_RECORDS_PER_STEP records, and every upstream request (list calls included) is paced with
 * step.sleep. Connector failures end the run without touching passes. A run that dies outside the
 * connector handling is recorded as errored before the error propagates.
 */
export async function executeSync(
  sctx: ServiceContext,
  rawStep: StepLike,
  p: SyncRunParams,
): Promise<void> {
  await assertSyncAuthority(sctx, p);
  const step = guardRun(rawStep, sctx, p);
  try {
    await runSync(sctx, step, p);
  } catch (error) {
    if (error instanceof RunSupersededError) {
      sctx.log.info('connection.sync_superseded', {
        connectionId: p.connectionId,
        code: 'SUPERSEDED',
      });
      await syncReport(sctx, p).ended({ failed: false, stale: true, totals: emptyTotals() });
      return;
    }
    if (
      error instanceof AppError &&
      (error.code === 'CREDENTIAL_REF_KEYSET_UNAVAILABLE' || error.code === 'STALE_CONTEXT')
    )
      throw error;
    sctx.log.error('connection.sync_aborted', { connectionId: p.connectionId, code: 'INTERNAL' });
    await syncReport(sctx, p).fail(error);
    await recordAbort(sctx, step, p);
    throw error;
  }
}

async function runSync(sctx: ServiceContext, step: StepLike, p: SyncRunParams): Promise<void> {
  assertSyncChain(p.chain);
  assertSyncWindow(p.window);
  const seq = p.chain?.seq ?? 0;
  const budget = p.writeBudget ?? WRITE_BUDGET_PER_INSTANCE;
  const [report, start] = [syncReport(sctx, p), await step.do('start', () => startRun(sctx, p))];
  assertSyncStart(start, p);
  if (start.ok && start.settle) step.arm?.();
  const startedAt = p.chain?.startedAt ?? start.startedAt;

  const totals = p.chain ? { ...p.chain.totals } : emptyTotals();
  const spentBefore = spent(totals);
  const samples: string[] = p.chain ? [...p.chain.samples] : [];
  let failure: Failure | null = null;
  let stale = false;
  let releaseBlocked: ReleaseBlockCode | undefined;
  let staleCode: 'STALE_CONTEXT' | 'STALE_GENERATION' = 'STALE_CONTEXT';
  if (!start.ok) {
    if (start.reason === 'GONE') {
      await markGone(sctx, step, p);
      await report.ended({ failed: true, stale: false, totals });
      return;
    }
    if (start.reason === 'STALE_GENERATION') {
      stale = true;
      staleCode = 'STALE_GENERATION';
    } else if (start.reason === 'STALE_CONTEXT' || start.reason === 'ORG_INACTIVE') {
      stale = true;
      staleCode = 'STALE_CONTEXT';
    } else {
      failure = { code: start.reason, httpStatus: null, retryAfterMs: null };
    }
  } else {
    await report.began();
    const limits = await step.do('limits', async () => {
      const row = await getConnection(sctx.env.DB, p.connectionId);
      const def = row ? connectors.get(row.connectorType) : undefined;
      return {
        rpm: row?.requestsPerMinute ?? def?.defaults.requestsPerMinute ?? 60,
        concurrency: row?.maxConcurrency ?? def?.defaults.maxConcurrency ?? 1,
        note: row && onMissingNote(row),
      };
    });
    if (limits.note && !p.chain) noteListing(samples, limits.note);
    const take = (r: StepResult): boolean => {
      if (!validStep(r)) {
        stale = true;
        staleCode = 'STALE_CONTEXT';
        return false;
      }
      add(totals, r);
      report.seen(totals);
      for (const sample of r.samples) if (samples.length < MAX_SAMPLES) samples.push(sample);
      failure ??= r.failure;
      releaseBlocked ??= r.releaseBlocked;
      if (r.stale) {
        stale = true;
        staleCode = r.staleCode === 'STALE_GENERATION' ? 'STALE_GENERATION' : 'STALE_CONTEXT';
      }
      return !r.failure && !r.stale;
    };
    const slice = Math.min(MAX_RECORDS_PER_STEP, Math.max(limits.concurrency, limits.rpm, 1));
    try {
      if (start.useList) {
        let cursor = p.window ? (p.chain?.cursor ?? null) : start.cursor;
        let settling = false;
        const maxPages = p.maxPages ?? MAX_PAGES_PER_RUN;
        for (let page = 0; page < maxPages; page++) {
          const current = cursor;
          const scope = pageScope(p, page);
          const fetched = await step.do(`page-${page}`, () =>
            fetchListPage(sctx, {
              ...scope,
              generation: p.generation,
              mode: start.mode,
              credentialKeysetCommitment: p.credentialKeysetCommitment,
              cursor: current,
              slice,
              ...(p.window ? { window: p.window } : {}),
            }),
          );
          if (!fetched.ok) {
            take(fetched.result);
            break;
          }
          if (!Array.isArray(fetched.requests)) {
            // A page step cached by an older deploy has no slice plan; stop as stale.
            stale = true;
            break;
          }
          let halted = false;
          for (let n = 0; n < fetched.requests.length; n++) {
            const i = n * slice;
            const r = await step.do(`page-${page}-apply-${i}`, () =>
              applySlice(sctx, {
                ...scope,
                generation: p.generation,
                mode: start.mode,
                from: i,
                to: i + slice,
                credentialKeysetCommitment: p.credentialKeysetCommitment,
                release: start.release,
              }),
            );
            if (!take(r)) {
              halted = true;
              break;
            }
            const requests = fetched.requests[n] ?? 0;
            if (requests > 0 && n + 1 < fetched.requests.length) {
              await step.sleep(`page-${page}-pace-${i}`, paceMs(requests, limits.rpm));
            }
          }
          if (fetched.count > 0)
            await step.do(`page-${page}-drop`, () => dropSyncPage(sctx, scope));
          if (halted) break;
          if (fetched.note) noteListing(samples, fetched.note);
          // Continue updating existing passes, but never advance past blocked issuance.
          if (!releaseBlocked && !p.window) {
            const moved = await step.do(`page-${page}-cursor`, () =>
              advanceCursor(sctx, {
                connectionId: p.connectionId,
                orgId: p.orgId,
                generation: p.generation,
                mode: start.mode,
                credentialKeysetCommitment: p.credentialKeysetCommitment,
                cursor: fetched.cursor,
                instanceId: p.instanceId,
              }),
            );
            if (moved?.stale !== false || moved.staleCode) {
              stale = true;
              staleCode =
                moved?.staleCode === 'STALE_GENERATION' ? 'STALE_GENERATION' : 'STALE_CONTEXT';
              break;
            }
          }
          if (!fetched.hasMore && (!start.settle || (settling && fetched.count === 0))) break;
          settling = !fetched.hasMore;
          cursor = fetched.cursor;
          // A window has no cursor to resume from but its own: a cut-off page run hands off like a full budget.
          const overBudget =
            spent(totals) - spentBefore >= budget || (!!p.window && page === maxPages - 1);
          // No hand-off while issuance is blocked (the cursor did not move) or past the chain cap.
          if (overBudget && (releaseBlocked || seq >= MAX_HANDOFFS)) {
            if (p.window) failure ??= stopBackfill(samples);
            else noteCapped(sctx, p.connectionId, samples);
            break;
          }
          // The next listChanges call is a request too.
          await step.sleep(`page-${page}-list-pace`, paceMs(1, limits.rpm));
          // The cursor is saved; a fresh instance carries on from it with a new subrequest budget.
          if (overBudget) {
            const next: SyncChain = {
              seq: seq + 1,
              startedAt,
              totals: { ...totals },
              samples: [...samples],
              ...(p.window ? { cursor: fetched.cursor } : {}),
            };
            const handed = await step.do(`handoff-${next.seq}`, () =>
              handOff(sctx, { ...p, mode: start.mode }, next),
            );
            if (handed.started) return;
            stale = true;
            staleCode =
              handed.staleCode === 'STALE_GENERATION' ? 'STALE_GENERATION' : 'STALE_CONTEXT';
            break;
          }
        }
      } else if (p.window) {
        failure = { code: 'CONFIG', httpStatus: null, retryAfterMs: null };
      } else {
        const due = await step.do('due', () =>
          dueRefs(sctx, {
            connectionId: p.connectionId,
            orgId: p.orgId,
            generation: p.generation,
            mode: start.mode,
            credentialKeysetCommitment: p.credentialKeysetCommitment,
          }),
        );
        const refs = !due?.staleCode && Array.isArray(due?.refs) ? due.refs : null;
        if (refs === null) {
          stale = true;
          staleCode = due?.staleCode === 'STALE_GENERATION' ? 'STALE_GENERATION' : 'STALE_CONTEXT';
        }
        for (let i = 0; refs && i < refs.length; i += limits.concurrency) {
          const chunk = refs.slice(i, i + limits.concurrency);
          const r = await step.do(`chunk-${i}`, () =>
            runRefs(sctx, {
              connectionId: p.connectionId,
              orgId: p.orgId,
              generation: p.generation,
              mode: start.mode,
              credentialKeysetCommitment: p.credentialKeysetCommitment,
              refs: chunk,
              release: start.release,
            }),
          );
          if (!take(r)) break;
          if (i + limits.concurrency < refs.length) {
            await step.sleep(`pace-${i}`, paceMs(chunk.length, limits.rpm));
          }
        }
      }
    } catch (error) {
      if (error instanceof RunSupersededError) throw error;
      sctx.log.error('connection.sync_failed', { connectionId: p.connectionId, code: 'INTERNAL' });
      failure = { code: 'INTERNAL', httpStatus: null, retryAfterMs: null };
    }
  }

  await assertSyncAuthority(sctx, p);
  const saving = await report.saving();
  await step.do('finish', () =>
    closeSyncRun(sctx, p, {
      ...(start.mode !== undefined ? { connectionMode: start.mode } : {}),
      totals,
      failure,
      stale,
      staleCode,
      ...(releaseBlocked ? { releaseBlocked } : {}),
      startedAt,
      errorDetail: samples.length ? samples.join('\n') : null,
    }),
  );
  await saving.done();
  await report.ended({ failed: Boolean(failure), stale, totals });
}
