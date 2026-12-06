import type { ListWindow } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ConnectionReleaseSnapshot } from './records.ts';
import type { ConnectionRow } from './repo.ts';
import { classify, type Failure } from './runtime.ts';
import { applyChanges } from './sync-apply.ts';
import {
  type StepResult,
  stopped,
  syncContext,
  syncKeysetCurrent,
  tryPrepare,
} from './sync-context.ts';
import { type PageScope, putSyncPage, readSyncPage } from './sync-page-store.ts';
import { applyVoidHold } from './sync-void-guard.ts';

export type PageFetch =
  | {
      ok: true;
      /** Changes in the page, held in R2 by `PageScope`; step state keeps counts only. */
      count: number;
      /** Upstream requests each slice will make, for pacing. */
      requests: number[];
      cursor: string | null;
      hasMore: boolean;
      note?: string;
    }
  | { ok: false; result: StepResult };

/** The listChanges request for one page. Applying and the cursor move are separate steps. */
export async function fetchListPage(
  sctx: ServiceContext,
  p: {
    connectionId: string;
    orgId: string;
    generation: number;
    mode: ConnectionRow['mode'];
    cursor: string | null;
    credentialKeysetCommitment: string;
    window?: ListWindow;
    runId: string;
    instanceId: string;
    page: number;
    slice: number;
  },
): Promise<PageFetch> {
  if (!(await syncKeysetCurrent(sctx, p.credentialKeysetCommitment)))
    return { ok: false, result: stopped(null, true, p.cursor) };
  const context = await syncContext(sctx, p.connectionId, p.orgId, p.generation, p.mode);
  if (!context.conn) return { ok: false, result: stopped(null, true, p.cursor, context.staleCode) };
  const conn = context.conn;
  const prep = await tryPrepare(sctx, conn, p.runId);
  if ('code' in prep) return { ok: false, result: stopped(prep, false, p.cursor) };
  if (!prep.def.listChanges) {
    const failure: Failure = { code: 'CONFIG', httpStatus: null, retryAfterMs: null };
    return { ok: false, result: stopped(failure, false, p.cursor) };
  }
  if (!(await syncKeysetCurrent(sctx, p.credentialKeysetCommitment)))
    return { ok: false, result: stopped(null, true, p.cursor) };
  const current = await syncContext(sctx, p.connectionId, p.orgId, p.generation, p.mode);
  if (!current.conn) return { ok: false, result: stopped(null, true, p.cursor, current.staleCode) };
  try {
    const page = await prep.def.listChanges(prep.cc, p.cursor, p.window);
    // Slices apply one after another and the guard sees only a slice, so a page of removals is checked whole.
    if (page.changes.some((c) => c.missing)) {
      if (!prep.def.capabilities.read?.missingFromSnapshot) {
        const failure: Failure = { code: 'CONFIG', httpStatus: null, retryAfterMs: null };
        return { ok: false, result: stopped(failure, false, p.cursor) };
      }
      const held = await applyVoidHold(sctx, conn, page.changes, page.missingTotal);
      if (held) return { ok: false, result: stopped(held, false, p.cursor) };
    }
    const requests: number[] = [];
    for (let i = 0; i < page.changes.length; i += p.slice)
      requests.push(
        page.changes.slice(i, i + p.slice).filter((c) => !c.deleted && !c.missing && !c.record)
          .length,
      );
    if (page.changes.length > 0) await putSyncPage(sctx, p, page.changes);
    return {
      ok: true,
      count: page.changes.length,
      requests,
      cursor: page.cursor,
      hasMore: page.hasMore,
      ...(page.note ? { note: page.note } : {}),
    };
  } catch (error) {
    return { ok: false, result: stopped(classify(error), false, p.cursor) };
  }
}

/** The chain seq is in the key: hand-off children share a runId and instanceId and restart at page 0. */
export const pageScope = (
  p: {
    orgId: string;
    connectionId: string;
    runId: string;
    instanceId: string;
    chain?: { seq: number };
  },
  page: number,
): PageScope => ({
  orgId: p.orgId,
  connectionId: p.connectionId,
  runId: p.runId,
  instanceId: `${p.instanceId}-c${p.chain?.seq ?? 0}`,
  page,
});

/** Applies one slice of a page read back from R2; a retried slice reads the same page and range. */
export async function applySlice(
  sctx: ServiceContext,
  p: {
    connectionId: string;
    orgId: string;
    generation: number;
    mode: ConnectionRow['mode'];
    runId: string;
    instanceId: string;
    page: number;
    from: number;
    to: number;
    release: ConnectionReleaseSnapshot;
    credentialKeysetCommitment: string;
  },
): Promise<StepResult> {
  if (!(await syncKeysetCurrent(sctx, p.credentialKeysetCommitment)))
    return stopped(null, true, null);
  const context = await syncContext(sctx, p.connectionId, p.orgId, p.generation, p.mode);
  if (!context.conn) return stopped(null, true, null, context.staleCode);
  const conn = context.conn;
  const prep = await tryPrepare(sctx, conn);
  if ('code' in prep) return stopped(prep, false, null);
  const held = await readSyncPage(sctx, p);
  if (!held)
    return stopped({ code: 'INTERNAL', httpStatus: null, retryAfterMs: null }, false, null);
  const { totals, failure, samples, stale, staleCode, releaseBlocked } = await applyChanges(
    sctx,
    conn,
    prep,
    held.slice(p.from, p.to),
    p.release,
    undefined,
    p.credentialKeysetCommitment,
  );
  return {
    ...totals,
    failure,
    stale,
    ...(stale ? { staleCode: staleCode ?? ('STALE_CONTEXT' as const) } : {}),
    ...(releaseBlocked ? { releaseBlocked } : {}),
    cursor: null,
    hasMore: false,
    samples,
  };
}
