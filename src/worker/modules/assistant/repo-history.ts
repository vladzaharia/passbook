import { all, first } from '../../platform/db.ts';

export interface AppliedRun {
  runId: string;
  version: string;
  credits: number;
  appliedAt: number | null;
  createdBy: string;
  prompt: string | null;
}

/** Runs of the org that saved a version of this template, with the run's first member message. */
export const appliedRuns = (db: D1Database, orgId: string, templateId: string) =>
  all<{
    run_id: string;
    version: string;
    credits: number;
    ended_at: number | null;
    created_by: string;
    prompt: string | null;
  }>(
    db,
    `SELECT r.id AS run_id, json_extract(r.draft, '$.applied.versionId') AS version,
        r.credits_charged AS credits, r.ended_at, t.created_by,
        (SELECT m.content FROM ai_run_messages m
          WHERE m.org_id = r.org_id AND m.run_id = r.id AND m.seq = 0) AS prompt
     FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id AND t.org_id = r.org_id
     WHERE r.org_id = ? AND json_extract(r.draft, '$.applied.templateId') = ?
       AND json_extract(r.draft, '$.applied.versionId') IS NOT NULL
     ORDER BY r.started_at`,
    [orgId, templateId],
  );

/** The version row saved last. A head on any other version was moved there. */
export async function newestVersion(db: D1Database, templateId: string): Promise<string | null> {
  const row = await first<{ version: string }>(
    db,
    'SELECT version FROM template_versions WHERE template_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    [templateId],
  );
  return row?.version ?? null;
}
