import type { DraftAsset } from '../../../../shared/designer-ops/doc.ts';
import { writePart } from '../../../platform/authority-include.ts';
import { all, first, run } from '../../../platform/db.ts';

export type DraftBase =
  | { blueprintId: string }
  | { templateId: string; version: string }
  | { passId: string; revision: number };

/** One input field a pass run would change: its value now and after. `after` null removes the field. */
export interface PassChange {
  field: string;
  before: unknown;
  after: unknown;
}

/** What a run keeps in `ai_runs.draft`: the base and ops (not the built files), so apply can rebuild them. */
export interface StoredDraft {
  base: DraftBase;
  ops: Record<string, unknown>[];
  /** A pass run's proposed input changes; `base` names the pass and the revision they were made on. */
  changes?: PassChange[];
  /** Legacy: image bytes older drafts kept. New drafts keep none; the run's images are read by name. */
  assets?: DraftAsset[];
  testInput?: Record<string, unknown>;
  /** Targets the member must confirm; set when the run ends as a question for them. */
  links?: string[];
  /** Apply progress, so a replayed step resumes instead of making a second template. */
  applied?: {
    templateId?: string;
    /** The version the fork committed; the release and pass use exactly it, never a later head. */
    versionId?: string;
    releaseId?: string;
    releaseGeneration?: number;
    passId?: string | null;
    /** A pass proposal's committed revision: a retried apply returns it instead of reporting stale. */
    revision?: number;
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

/** Drops the stored draft: the run's last check failed, so an earlier draft must not be proposed. */
export async function clearDraft(
  db: D1Database,
  orgId: string,
  runId: string,
  now: number,
): Promise<void> {
  await run(db, 'UPDATE ai_runs SET draft = NULL, updated_at = ? WHERE org_id = ? AND id = ?', [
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

/** The thread's result, written in the same batch as the run's template (the part carries `{grant}`). */
export const threadResultPart = (templateId: string, runId: string) =>
  writePart(
    `UPDATE ai_threads SET result_template_id = ?
     WHERE id = (SELECT thread_id FROM ai_runs WHERE id = ? AND org_id = {org})
       AND org_id = {org} AND result_template_id IS NULL AND {grant}`,
    [templateId, runId],
  );

/** What the member typed in the thread: the description and every follow-up (never images or tool output). */
export async function memberTextOf(db: D1Database, orgId: string, runId: string): Promise<string> {
  const rows = await all<{ content: string }>(
    db,
    `SELECT content FROM ai_run_messages
     WHERE org_id = ? AND seq = 0 AND thread_id = (SELECT thread_id FROM ai_runs WHERE org_id = ? AND id = ?)
     ORDER BY created_at`,
    [orgId, orgId, runId],
  );
  return rows.map((r) => r.content).join('\n');
}
