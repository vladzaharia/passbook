import type { SqlValue } from '../../platform/db.ts';
import { entitlementsOfRows } from '../../platform/entitlements.ts';
import { entitlementRowsStmt } from '../../platform/repo-entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { planHistoryProofSnapshotsForOrg } from './display-history-plan.ts';
import type { ScanActor } from './guard.ts';
import { byIdStmt, type Candidate, candidatesOf } from './repo-lookup.ts';
import type { LookupHistoryProof } from './repo-lookup-history.ts';
import type { SearchRow } from './repo-search.ts';

export interface PageReads {
  candidates: Candidate[];
  entitlements: ReturnType<typeof entitlementsOfRows> | undefined;
  history: Map<string, LookupHistoryProof>;
}

/** The candidates, entitlements and last-scan proofs of a search page after the first, in one batch. */
export async function readPage(
  ctx: ServiceContext,
  actor: ScanActor,
  keys: { credentialKeysetCommitment: string },
  pageRows: readonly SearchRow[],
): Promise<PageReads> {
  const historyPlan = planHistoryProofSnapshotsForOrg(
    ctx,
    {
      orgId: actor.orgId,
      mode: actor.mode,
      credentialKeysetCommitment: keys.credentialKeysetCommitment,
    },
    pageRows.flatMap((row) => (row.last_scan_id ? [row.last_scan_id] : [])),
  );
  const candidateStmts = pageRows.map((row) => byIdStmt(ctx.env.DB, actor.orgId, row.id));
  const results =
    candidateStmts.length || historyPlan.stmts.length
      ? await ctx.env.DB.batch([
          ...candidateStmts,
          ...historyPlan.stmts,
          entitlementRowsStmt(ctx.env.DB, actor.orgId),
        ])
      : [];
  return {
    candidates: results.slice(0, candidateStmts.length).flatMap((result) => candidatesOf(result)),
    entitlements: results.length
      ? entitlementsOfRows(
          ctx,
          actor.orgId,
          (results[results.length - 1]?.results ?? []) as { key: string; value: string }[],
        )
      : undefined,
    history: await historyPlan.finish(results.slice(candidateStmts.length, results.length - 1)),
  };
}

/** The ids of a search page, as a subquery for statements that read the page's passes. */
export const pageIds = (page: { sql: string; params: readonly SqlValue[] }) => ({
  sql: `SELECT page.id FROM (${page.sql}) page`,
  params: page.params,
});
