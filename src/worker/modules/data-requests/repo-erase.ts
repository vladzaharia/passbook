import { all, first } from '../../platform/db.ts';
import { mapPass, type Pass } from '../passes/repo-map.ts';
import type { RequestRow } from './repo.ts';

export type ErasePhase = 'pending' | 'voided' | 'retired' | 'deleted' | 'scrubbed';

export interface ErasePassRow {
  pass_ref: string;
  pass_id: string | null;
  phase: ErasePhase;
}

/** An erasure the job may work on: the request by id, whatever its org. */
export const eraseRequest = (db: D1Database, id: string) =>
  first<RequestRow>(db, "SELECT * FROM data_requests WHERE id = ? AND kind = 'erasure'", [id]);

/** The snapshot rows still to do, in ref order after `after`. */
export const unfinishedPasses = (db: D1Database, requestId: string, after: string, limit: number) =>
  all<ErasePassRow>(
    db,
    `SELECT pass_ref, pass_id, phase FROM data_request_passes
     WHERE request_id = ? AND phase IN ('pending', 'voided', 'retired') AND pass_ref > ?
     ORDER BY pass_ref LIMIT ?`,
    [requestId, after, limit],
  );

export async function phaseCounts(
  db: D1Database,
  requestId: string,
): Promise<{ total: number; unfinished: number; deleted: number }> {
  const row = await first<{ total: number; unfinished: number; deleted: number }>(
    db,
    `SELECT count(*) AS total,
       coalesce(sum(phase IN ('pending', 'voided', 'retired')), 0) AS unfinished,
       coalesce(sum(phase IN ('deleted', 'scrubbed')), 0) AS deleted
     FROM data_request_passes WHERE request_id = ?`,
    [requestId],
  );
  return row ?? { total: 0, unfinished: 0, deleted: 0 };
}

export const refsOf = async (db: D1Database, requestId: string): Promise<string[]> =>
  (
    await all<{ pass_ref: string }>(
      db,
      'SELECT pass_ref FROM data_request_passes WHERE request_id = ? ORDER BY pass_ref',
      [requestId],
    )
  ).map((r) => r.pass_ref);

export async function loadPass(db: D1Database, orgId: string, id: string): Promise<Pass | null> {
  const row = await first<Parameters<typeof mapPass>[0]>(
    db,
    'SELECT * FROM passes WHERE org_id = ? AND id = ?',
    [orgId, id],
  );
  return row ? mapPass(row) : null;
}

/** Signature images of the pass's agreement acceptances: the rows cascade, the files do not. */
export async function signatureKeys(db: D1Database, passId: string): Promise<string[]> {
  const rows = await all<{ signature_key: string }>(
    db,
    'SELECT signature_key FROM scan_agreement_acceptances WHERE pass_id = ? AND signature_key IS NOT NULL',
    [passId],
  );
  return rows.map((r) => r.signature_key);
}

/** Requests the sweep picks up: `erasing` ones, and `on_hold` ones whose unfinished passes are all free. */
export const sweepable = (db: D1Database, limit: number) =>
  all<{ id: string }>(
    db,
    `SELECT r.id FROM data_requests r
     WHERE r.kind = 'erasure' AND (r.state = 'erasing' OR (r.state = 'on_hold' AND NOT EXISTS (
       SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL AND h.org_id = r.org_id
         AND (h.pass_id IS NULL OR h.pass_id IN (
           SELECT p.pass_id FROM data_request_passes p
           WHERE p.request_id = r.id AND p.phase IN ('pending', 'voided', 'retired') AND p.pass_id IS NOT NULL)))))
     ORDER BY r.created_at LIMIT ?`,
    [limit],
  );

/** The receipt lands only while no snapshot row is short of the final phase. */
export const receiptGate = (requestId: string, finalPhase: ErasePhase) => ({
  sql: '(SELECT count(*) FROM data_request_passes WHERE request_id = ? AND phase <> ?) = ?',
  params: [requestId, finalPhase, 0],
});
