import type { DraftAsset } from '../../../../shared/designer-ops/doc.ts';
import { first, run } from '../../../platform/db.ts';

export type DraftBase = { blueprintId: string } | { templateId: string; version: string };

/** What a run keeps in `ai_runs.draft`: the base and ops (not the built files), so apply can rebuild them. */
export interface StoredDraft {
  base: DraftBase;
  ops: Record<string, unknown>[];
  /** The run's own images (D13), written when the run starts. Ops point at them by name. */
  assets?: DraftAsset[];
  testInput?: Record<string, unknown>;
  /** Apply progress, so a replayed step resumes instead of making a second template. */
  applied?: {
    templateId?: string;
    releaseId?: string;
    releaseGeneration?: number;
    passId?: string | null;
  };
}

export async function loadDraft(
  db: D1Database,
  orgId: string,
  runId: string,
): Promise<StoredDraft | null> {
  const row = await first<{ draft: string | null }>(
    db,
    'SELECT draft FROM ai_runs WHERE org_id = ? AND id = ?',
    [orgId, runId],
  );
  return row?.draft ? (JSON.parse(row.draft) as StoredDraft) : null;
}

export async function saveDraft(
  db: D1Database,
  orgId: string,
  runId: string,
  draft: StoredDraft,
  now: number,
): Promise<void> {
  await run(db, 'UPDATE ai_runs SET draft = ?, updated_at = ? WHERE org_id = ? AND id = ?', [
    JSON.stringify(draft),
    now,
    orgId,
    runId,
  ]);
}

/** Live templates of an org: the count the template limit is checked against. */
export async function countTemplates(db: D1Database, orgId: string): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM templates WHERE org_id = ? AND status <> 'deleted'",
    [orgId],
  );
  return row?.n ?? 0;
}

/**
 * The template a replayed apply already made for this run: a live template of the org from the same
 * blueprint and name, made by the same person since the run started. A crash between the template write
 * and the progress write leaves exactly this row, and the org's unique slug allows only one.
 */
export async function findRunTemplate(
  db: D1Database,
  orgId: string,
  runId: string,
  blueprintId: string,
  name: string,
  userId: string | null,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT t.id FROM templates t
     WHERE t.org_id = ? AND t.source_blueprint = ? AND t.name = ? AND t.status <> 'deleted'
       ${userId ? 'AND t.created_by = ?' : ''}
       AND t.created_at >= (SELECT r.started_at FROM ai_runs r WHERE r.org_id = ? AND r.id = ?)
     ORDER BY t.created_at LIMIT 1`,
    [orgId, blueprintId, name, ...(userId ? [userId] : []), orgId, runId],
  );
  return row?.id ?? null;
}
