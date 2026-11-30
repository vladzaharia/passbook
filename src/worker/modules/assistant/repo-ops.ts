import { first, run } from '../../platform/db.ts';

/** The tracked operation of a run, written once the operation exists. */
export async function runOperationId(
  db: D1Database,
  orgId: string,
  runId: string,
): Promise<string | null> {
  const row = await first<{ operation_id: string | null }>(
    db,
    'SELECT operation_id FROM ai_runs WHERE org_id = ? AND id = ?',
    [orgId, runId],
  );
  return row?.operation_id ?? null;
}

export async function setRunOperation(
  db: D1Database,
  orgId: string,
  runId: string,
  operationId: string,
): Promise<void> {
  await run(db, 'UPDATE ai_runs SET operation_id = ? WHERE org_id = ? AND id = ?', [
    operationId,
    orgId,
    runId,
  ]);
}

export interface ThreadRow {
  id: string;
  orgId: string;
  createdBy: string;
  targetKind: 'new' | 'template' | 'pass';
  targetId: string | null;
  resultTemplateId: string | null;
  title: string | null;
  createdAt: number;
  lastActivityAt: number;
}

/** A thread the caller created in this org; any other is absent. */
export async function getOwnThread(
  db: D1Database,
  orgId: string,
  userId: string,
  id: string,
): Promise<ThreadRow | null> {
  const r = await first<{
    id: string;
    org_id: string;
    created_by: string;
    target_kind: ThreadRow['targetKind'];
    target_id: string | null;
    result_template_id: string | null;
    title: string | null;
    created_at: number;
    last_activity_at: number;
  }>(
    db,
    `SELECT id, org_id, created_by, target_kind, target_id, result_template_id, title, created_at, last_activity_at
     FROM ai_threads WHERE id = ? AND org_id = ? AND created_by = ? AND purged_at IS NULL`,
    [id, orgId, userId],
  );
  return r
    ? {
        id: r.id,
        orgId: r.org_id,
        createdBy: r.created_by,
        targetKind: r.target_kind,
        targetId: r.target_id,
        resultTemplateId: r.result_template_id,
        title: r.title,
        createdAt: r.created_at,
        lastActivityAt: r.last_activity_at,
      }
    : null;
}

export async function runIdOfOperation(
  db: D1Database,
  orgId: string,
  operationId: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    'SELECT id FROM ai_runs WHERE org_id = ? AND operation_id = ?',
    [orgId, operationId],
  );
  return row?.id ?? null;
}
